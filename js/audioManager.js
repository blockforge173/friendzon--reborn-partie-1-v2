"use strict";

/*
 * FRIENDZONÉ REBORN — Audio Manager V4.1
 *
 * API V4 conservée, sans dépendance.
 * Fonds : utilisateur × mix artistique interpolé × fondu × ducking.
 * Effets : utilisateur × mix global des effets × mix propre au son.
 *
 * Les getters obtenirVolumeFinal* conservent leur sens V4 : niveau cible
 * utilisateur × artistique, avant fondu et ducking. obtenirEtatMixage()
 * expose aussi les niveaux effectivement appliqués dans "joue".
 *
 * Ajouts facultatifs, compatibles avec les appels V4 :
 *   setVolumeMixAmbiance(0.25, 800) : variation du mix en 800 ms.
 *   jouerSon("nouveau-bip", 1, { notification: true }) : classification.
 *   jouerSon("eva", 1, { notification: false }) : effet sans ducking.
 *
 * changerAmbiance(nomActuel, duree, mix) fait varier le mix sans recharger
 * le fichier ni toucher à currentTime. Une transition entre deux fichiers
 * reste séquentielle : sortie puis entrée, chacune de la durée demandée.
 */
const audioManager = {
    musique: new Audio(),
    ambiance: new Audio(),
    musiqueActuelle: "",
    ambianceActuelle: "",
    musiqueEnPause: false,
    ambianceEnPause: false,
    audioDebloque: false,

    // Propriétés historiques utilisées par parametres.js.
    volumeMusique: 0.80,
    volumeAmbiance: 0.15,
    volumeEffets: 0.15,
    volumeMixMusique: 1,
    volumeMixAmbiance: 1,
    volumeMixEffets: 1,
    chemins: {
        musique: "audio/",
        ambiance: "audio/ambiance/",
        sons: "audio/sons/"
    },

    intervalleMusique: null,
    intervalleAmbiance: null,
    // Conservés pour compatibilité. Aucun changement de piste n'est
    // désormais déclenché par un timeout indépendant du fondu.
    timerChangementMusique: null,
    timerChangementAmbiance: null,
    typeFonduMusique: "",
    typeFonduAmbiance: "",
    sonsActifs: new Set(),

    // Liste explicite issue des sons de dialogue et des notifications V4.
    // Les bruits de scène inconnus (porte, tonnerre...) restent des effets.
    sonsNotifications: new Set([
        "notification", "sms", "telephone", "succes", "choix-important",
        "systeme", "joueur", "eva", "zoe", "emelyne", "bryan",
        "christophe", "lieutenant-morel", "eleve", "agentaccueil",
        "agent-accueil", "claire", "lena"
    ]),
    ducking: {
        actif: true,
        musique: 0.85,
        ambiance: 0.75,
        attaque: 120,
        relache: 320
    },

    _initialise: false,
    _enPause: false,
    _pistes: null,
    _debloquerAudio: null,
    _notificationsActives: new Set(),
    _duck: { musique: 1, ambiance: 1 },
    _cibleDuck: { musique: 1, ambiance: 1 },
    _intervalleDuck: null,

    initialiser() {
        if (this._initialise) return;
        this._initialise = true;
        this._pistes = {};
        for (const canal of ["musique", "ambiance"]) {
            const audio = this[canal];
            this._pistes[canal] = {
                gain: 1,
                mix: this["volumeMix" + this._suffixe(canal)],
                fondu: null,
                mixage: null,
                suivant: null,
                intention: false,
                pret: false,
                bloque: false,
                lecture: 0,
                dernierTick: 0
            };
            audio.loop = true;
            audio.preload = "auto";
            audio.addEventListener("playing", () => {
                const piste = this._pistes[canal];
                if (audio.paused || audio.readyState < 3 || !piste.intention) return;
                if (this._enPause || this[canal + "EnPause"]) {
                    audio.pause();
                    return;
                }
                piste.pret = true;
                piste.bloque = false;
                this._demarrerHorloge(canal);
            });
            audio.addEventListener("pause", () => {
                // Un ancien événement pause peut arriver après un nouveau play().
                if (!audio.paused) return;
                const piste = this._pistes[canal];
                piste.pret = false;
                this._arreterHorloge(canal);
                if (piste.intention && !piste.bloque) {
                    this[canal + "EnPause"] = true;
                }
            });
            audio.addEventListener("waiting", () => {
                if (audio.readyState >= 3) return;
                this._pistes[canal].pret = false;
                this._arreterHorloge(canal);
            });
            audio.addEventListener("error", () => {
                if (!audio.error) return;
                const piste = this._pistes[canal];
                piste.lecture += 1;
                piste.intention = false;
                piste.pret = false;
                piste.bloque = false;
                piste.suivant = null;
                piste.mixage = null;
                this[canal + "EnPause"] = false;
                this._arreterFondu(canal);
            });
        }
        this.actualiserVolumeMusique();
        this.actualiserVolumeAmbiance();
        this._installerDeblocage();
        console.log("audioManager V4.1 initialisé.");
    },

    limiterVolume(volume) {
        const valeur = Number(volume);
        return Number.isFinite(valeur) ? Math.max(0, Math.min(1, valeur)) : 0;
    },

    normaliserVolumeMix(volume, valeurParDefaut = 1) {
        return this.limiterVolume(
            volume === undefined || volume === null || volume === ""
                ? valeurParDefaut : volume
        );
    },

    calculerVolumeFinal(volumeUtilisateur, volumeMix = 1) {
        return this.limiterVolume(volumeUtilisateur) * this.limiterVolume(volumeMix);
    },

    obtenirVolumeFinalMusique() {
        return this.calculerVolumeFinal(this.volumeMusique, this.volumeMixMusique);
    },

    obtenirVolumeFinalAmbiance() {
        return this.calculerVolumeFinal(this.volumeAmbiance, this.volumeMixAmbiance);
    },

    obtenirVolumeFinalEffets(volumeMixSon = 1) {
        return this.calculerVolumeFinal(
            this.volumeEffets,
            this.limiterVolume(this.volumeMixEffets *
                this.normaliserVolumeMix(volumeMixSon, 1))
        );
    },

    actualiserVolumeMusique() {
        this._appliquerVolume("musique");
    },

    actualiserVolumeAmbiance() {
        this._appliquerVolume("ambiance");
    },

    actualiserVolumeEffetsActifs() {
        for (const entree of this.sonsActifs) {
            if (!entree || !entree.audio) continue;
            entree.audio.volume = this.obtenirVolumeFinalEffets(entree.volumeMix);
            if (entree.actualiserNotification) entree.actualiserNotification();
        }
    },

    construireChemin(dossier, nom) {
        if (typeof nom !== "string" || nom.trim() === "") return "";
        const nomNettoye = nom.trim();
        return dossier + nomNettoye +
            (/\.(mp3|ogg|wav|m4a|aac|flac)$/i.test(nomNettoye) ? "" : ".mp3");
    },

    async lancerLecture(audio, nom = "audio") {
        if (!audio) return false;
        const canal = audio === this.musique ? "musique" :
            audio === this.ambiance ? "ambiance" : null;
        const piste = canal && this._pistes && this._pistes[canal];
        let tentative = 0;
        if (piste) {
            if (this._enPause || !this[canal + "Actuelle"]) return false;
            this[canal + "EnPause"] = false;
            piste.intention = true;
            piste.bloque = false;
            tentative = ++piste.lecture;
        }
        try {
            await audio.play();
            if (piste) {
                if (tentative !== piste.lecture || !piste.intention ||
                    this._enPause || this[canal + "EnPause"] || audio.paused) {
                    return false;
                }
                piste.pret = audio.readyState >= 3;
                this._demarrerHorloge(canal);
            }
            this.audioDebloque = true;
            return true;
        } catch (erreur) {
            // Une ancienne promesse ne doit pas affecter la nouvelle piste.
            if (piste && tentative !== piste.lecture) return false;
            if (piste) {
                piste.pret = false;
                this._arreterHorloge(canal);
                piste.bloque = !!erreur && erreur.name === "NotAllowedError";
                if (piste.bloque) {
                    this.audioDebloque = false;
                    this._installerDeblocage();
                }
            }
            if (!erreur || erreur.name !== "AbortError") {
                console.warn("audioManager : lecture impossible ou bloquée : " + nom, erreur);
            }
            return false;
        }
    },

    annulerChangementMusique() { this._annulerChangement("musique"); },
    annulerChangementAmbiance() { this._annulerChangement("ambiance"); },
    arreterFonduMusique() { this._arreterFondu("musique"); },
    arreterFonduAmbiance() { this._arreterFondu("ambiance"); },

    setVolumeMixMusique(volume = 1) {
        return this._reglerMix("musique", volume, 0);
    },

    setVolumeMixAmbiance(volume = 1, duree = 0) {
        return this._reglerMix("ambiance", volume, duree);
    },

    setVolumeMixEffets(volume = 1) {
        this.volumeMixEffets = this.normaliserVolumeMix(volume, 1);
        this.actualiserVolumeEffetsActifs();
        return this.volumeMixEffets;
    },

    jouerMusique(nom, volumeMix = 1) {
        this._jouerFond("musique", nom, volumeMix, 0, false);
    },

    fadeIn(nom, duree = 1200, volumeMix = 1) {
        if (typeof nom !== "string" || !nom.trim()) return;
        this._jouerFond("musique", nom, volumeMix, duree, true);
    },

    fadeOut(duree = 1200, arreterCompletement = true) {
        this._sortirFond("musique", duree, arreterCompletement);
    },

    changerMusique(nom, duree = 800, volumeMix = 1) {
        this._changerFond("musique", nom, duree, volumeMix);
    },

    arreterMusique() { this._arreterFond("musique"); },

    jouerAmbiance(nom, volumeMix = 1) {
        this._jouerFond("ambiance", nom, volumeMix, 0, false);
    },

    fadeInAmbiance(nom, duree = 800, volumeMix = 1) {
        if (typeof nom !== "string" || !nom.trim()) return;
        this._jouerFond("ambiance", nom, volumeMix, duree, true);
    },

    fadeOutAmbiance(duree = 800, arreterCompletement = true) {
        this._sortirFond("ambiance", duree, arreterCompletement);
    },

    changerAmbiance(nom, duree = 600, volumeMix = 1) {
        this._changerFond("ambiance", nom, duree, volumeMix);
    },

    arreterAmbiance() { this._arreterFond("ambiance"); },

    jouerSon(nom, volumeMix = 1, options = {}) {
        if (typeof nom !== "string" || !nom.trim() ||
            /^(aucun|aucune|none|false)$/i.test(nom.trim())) return null;
        const nomNettoye = nom.trim();
        const son = new Audio(this.construireChemin(this.chemins.sons, nomNettoye));
        const entree = {
            audio: son,
            volumeMix: this.normaliserVolumeMix(volumeMix, 1),
            notification: options && typeof options.notification === "boolean"
                ? options.notification : this._estNotification(nomNettoye),
            enLecture: false,
            terminee: false,
            nettoyer: null,
            actualiserNotification: null
        };
        son.preload = "auto";
        son.volume = this.obtenirVolumeFinalEffets(entree.volumeMix);

        const actualiser = () => {
            const audible = !entree.terminee && entree.notification &&
                entree.enLecture && !son.paused && !son.ended &&
                !son.muted && son.volume > 0;
            const etaitActive = this._notificationsActives.has(entree);
            if (audible === etaitActive) return;
            if (audible) this._notificationsActives.add(entree);
            else this._notificationsActives.delete(entree);
            this._actualiserDucking();
        };
        const lecture = () => {
            if (entree.terminee || son.paused || son.ended || son.readyState < 3) return;
            entree.enLecture = true;
            actualiser();
        };
        const suspendre = () => {
            if (!son.paused && son.readyState >= 3) return;
            entree.enLecture = false;
            actualiser();
        };
        const nettoyer = () => {
            if (entree.terminee) return;
            entree.terminee = true;
            entree.enLecture = false;
            // Retirer tous les écouteurs AVANT load(), qui émet d'autres événements.
            for (const [evenement, action] of ecouteurs) {
                son.removeEventListener(evenement, action);
            }
            this.sonsActifs.delete(entree);
            actualiser();
            son.pause();
            try { son.currentTime = 0; } catch (_) { /* Média non chargé. */ }
            son.removeAttribute("src");
            son.load();
        };
        const ecouteurs = [
            ["playing", lecture], ["pause", suspendre], ["waiting", suspendre],
            ["volumechange", actualiser], ["ended", nettoyer], ["error", nettoyer],
            ["abort", nettoyer], ["emptied", nettoyer]
        ];
        entree.nettoyer = nettoyer;
        entree.actualiserNotification = actualiser;
        this.sonsActifs.add(entree);
        for (const [evenement, action] of ecouteurs) son.addEventListener(evenement, action);
        this.lancerLecture(son, nomNettoye).then(reussie => {
            if (entree.terminee) return;
            if (reussie) lecture();
            else nettoyer();
        });
        return son;
    },

    arreterEffets() {
        for (const entree of Array.from(this.sonsActifs)) {
            if (entree && entree.nettoyer) entree.nettoyer();
        }
        this.sonsActifs.clear();
        this._notificationsActives.clear();
        this._actualiserDucking();
    },

    jouerSucces(volumeMix = 1) {
        return this.jouerSon("succes", volumeMix, { notification: true });
    },
    jouerChoixImportant(volumeMix = 1) {
        return this.jouerSon("choix-important", volumeMix, { notification: true });
    },
    jouerNotification(volumeMix = 1) {
        return this.jouerSon("notification", volumeMix, { notification: true });
    },
    jouerInformationPersonnage(volumeMix = 1) {
        return this.jouerSon("systeme", volumeMix, { notification: true });
    },

    // Comme en V4, la pause générale concerne les deux fonds.
    // Les effets ponctuels en cours ne sont pas rejoués à la reprise.
    pause() {
        if (this._enPause) return;
        this._enPause = true;
        for (const canal of ["musique", "ambiance"]) {
            const piste = this._pistes[canal];
            this[canal + "EnPause"] = this[canal + "EnPause"] ||
                !!(piste.intention && this[canal + "Actuelle"]);
            piste.lecture += 1;
            piste.pret = false;
            this._arreterHorloge(canal);
            this[canal].pause();
        }
    },

    reprendre() {
        this._enPause = false;
        for (const canal of ["musique", "ambiance"]) {
            const piste = this._pistes[canal];
            if (this[canal + "EnPause"] && this[canal + "Actuelle"] && piste.intention) {
                this._appliquerVolume(canal);
                this.lancerLecture(this[canal], this[canal + "Actuelle"]);
            }
        }
    },

    toutArreter() {
        this.arreterMusique();
        this.arreterAmbiance();
        this.arreterEffets();
        this._enPause = false;
        clearInterval(this._intervalleDuck);
        this._intervalleDuck = null;
        this._duck = { musique: 1, ambiance: 1 };
        this._cibleDuck = { musique: 1, ambiance: 1 };
        this.actualiserVolumeMusique();
        this.actualiserVolumeAmbiance();
    },

    setVolumeMusique(volume) {
        this.volumeMusique = this.limiterVolume(volume);
        this.actualiserVolumeMusique();
        this.sauvegarderVolumes();
        return this.volumeMusique;
    },
    setVolumeAmbiance(volume) {
        this.volumeAmbiance = this.limiterVolume(volume);
        this.actualiserVolumeAmbiance();
        this.sauvegarderVolumes();
        return this.volumeAmbiance;
    },
    setVolumeEffets(volume) {
        this.volumeEffets = this.limiterVolume(volume);
        this.actualiserVolumeEffetsActifs();
        this.sauvegarderVolumes();
        return this.volumeEffets;
    },

    sauvegarderVolumes() {
        try {
            localStorage.setItem("friendzoneRebornVolumes", JSON.stringify({
                musique: this.volumeMusique,
                ambiance: this.volumeAmbiance,
                effets: this.volumeEffets
            }));
        } catch (erreur) {
            console.warn("audioManager : impossible de sauvegarder les volumes.", erreur);
        }
    },

    chargerVolumes() {
        try {
            const sauvegarde = localStorage.getItem("friendzoneRebornVolumes");
            if (!sauvegarde) return;
            const volumes = JSON.parse(sauvegarde);
            if (!volumes || typeof volumes !== "object") return;
            for (const canal of ["musique", "ambiance", "effets"]) {
                if (volumes[canal] !== undefined) {
                    this["volume" + this._suffixe(canal)] = this.limiterVolume(volumes[canal]);
                }
            }
            this.actualiserVolumeMusique();
            this.actualiserVolumeAmbiance();
            this.actualiserVolumeEffetsActifs();
        } catch (erreur) {
            console.warn("audioManager : impossible de charger les volumes.", erreur);
        }
    },

    obtenirEtatMixage() {
        return {
            utilisateur: {
                musique: this.volumeMusique,
                ambiance: this.volumeAmbiance,
                effets: this.volumeEffets
            },
            artistique: {
                musique: this.volumeMixMusique,
                ambiance: this.volumeMixAmbiance,
                effets: this.volumeMixEffets
            },
            final: {
                musique: this.obtenirVolumeFinalMusique(),
                ambiance: this.obtenirVolumeFinalAmbiance(),
                effets: this.obtenirVolumeFinalEffets()
            },
            pistes: {
                musique: this.musiqueActuelle,
                ambiance: this.ambianceActuelle,
                effetsActifs: this.sonsActifs.size
            },
            joue: { musique: this.musique.volume, ambiance: this.ambiance.volume },
            ducking: {
                musique: this._duck.musique,
                ambiance: this._duck.ambiance,
                notificationsActives: this._notificationsActives.size
            }
        };
    },

    /* Internes : une seule implémentation pour les deux fonds, afin que les
       corrections de pause, de volume et de transition restent identiques. */
    _suffixe(canal) {
        return canal[0].toUpperCase() + canal.slice(1);
    },

    _maintenant() {
        return typeof performance !== "undefined" ? performance.now() : Date.now();
    },

    _duree(valeur) {
        const nombre = Number(valeur);
        return Number.isFinite(nombre) ? Math.max(0, nombre) : 0;
    },

    _nomFond(canal, nom) {
        if (nom === null || nom === undefined ||
            (canal === "musique" && typeof nom !== "string")) return "";
        const texte = String(nom).trim();
        return /^(aucun|aucune)$/i.test(texte) ? "" : texte;
    },

    _appliquerVolume(canal) {
        const suffixe = this._suffixe(canal);
        const piste = this._pistes && this._pistes[canal];
        // Compatibilité avec une affectation directe des propriétés V4.
        // Pendant une interpolation, la propriété publique reste sa cible.
        if (piste) {
            const cible = this.normaliserVolumeMix(this["volumeMix" + suffixe], 1);
            if (piste.mixage && piste.mixage.cible !== cible) {
                piste.mixage = null;
                if (!piste.fondu) this._arreterHorloge(canal);
            }
            if (!piste.mixage) piste.mix = cible;
        }
        this[canal].volume = this.limiterVolume(
            this.calculerVolumeFinal(this["volume" + suffixe],
                piste ? piste.mix : this["volumeMix" + suffixe]) *
            (piste ? piste.gain : 1) * this._duck[canal]
        );
    },

    _installerDeblocage() {
        if (this._debloquerAudio) return;
        this._debloquerAudio = () => {
            for (const type of ["click", "keydown", "touchstart"]) {
                document.removeEventListener(type, this._debloquerAudio);
            }
            this._debloquerAudio = null;
            this.audioDebloque = true;
            for (const canal of ["musique", "ambiance"]) {
                const piste = this._pistes[canal];
                if (piste.bloque && piste.intention && !this._enPause &&
                    !this[canal + "EnPause"]) {
                    this.lancerLecture(this[canal], this[canal + "Actuelle"]);
                }
            }
        };
        for (const type of ["click", "keydown", "touchstart"]) {
            document.addEventListener(type, this._debloquerAudio);
        }
    },

    _arreterHorloge(canal) {
        const cle = "intervalle" + this._suffixe(canal);
        clearInterval(this[cle]);
        this[cle] = null;
    },

    _demarrerHorloge(canal) {
        const piste = this._pistes[canal];
        const cle = "intervalle" + this._suffixe(canal);
        if (this[cle] !== null || (!piste.fondu && !piste.mixage) ||
            !piste.pret || this[canal].paused || this._enPause ||
            this[canal + "EnPause"]) return;
        piste.dernierTick = this._maintenant();
        this[cle] = setInterval(() => {
            if (!piste.pret || this[canal].paused || this._enPause ||
                this[canal + "EnPause"]) {
                this._arreterHorloge(canal);
                return;
            }
            const maintenant = this._maintenant();
            const delta = Math.max(0, maintenant - piste.dernierTick);
            piste.dernierTick = maintenant;
            let action = "";
            for (const [cleAnimation, cleValeur] of [["fondu", "gain"], ["mixage", "mix"]]) {
                const animation = piste[cleAnimation];
                if (!animation) continue;
                animation.ecoule += delta;
                const progression = Math.min(1, animation.ecoule / animation.duree);
                piste[cleValeur] = animation.depart +
                    (animation.cible - animation.depart) * progression;
                if (progression >= 1) {
                    piste[cleAnimation] = null;
                    if (cleAnimation === "fondu") {
                        this["typeFondu" + this._suffixe(canal)] = "";
                        action = animation.action;
                    }
                }
            }
            this._appliquerVolume(canal);
            if (!piste.fondu && !piste.mixage) this._arreterHorloge(canal);
            if (action) this._finFondu(canal, action);
        }, 20);
    },

    _arreterFondu(canal) {
        this._pistes[canal].fondu = null;
        this["typeFondu" + this._suffixe(canal)] = "";
        if (!this._pistes[canal].mixage) this._arreterHorloge(canal);
    },

    _annulerChangement(canal) {
        const piste = this._pistes[canal];
        const cle = "timerChangement" + this._suffixe(canal);
        clearTimeout(this[cle]);
        this[cle] = null;
        piste.suivant = null;
        if (piste.fondu && piste.fondu.action === "changer") this._arreterFondu(canal);
    },

    _reglerMix(canal, volume, duree) {
        const cible = this.normaliserVolumeMix(volume, 1);
        const piste = this._pistes[canal];
        const temps = this._duree(duree);
        this["volumeMix" + this._suffixe(canal)] = cible;
        if (temps === 0 || cible === piste.mix) {
            piste.mix = cible;
            piste.mixage = null;
            if (!piste.fondu) this._arreterHorloge(canal);
        } else if (!piste.mixage || piste.mixage.cible !== cible) {
            piste.mixage = {
                depart: piste.mix, cible: cible, duree: temps, ecoule: 0
            };
            this._demarrerHorloge(canal);
        }
        this._appliquerVolume(canal);
        return cible;
    },

    _commencerFondu(canal, cible, duree, action = "") {
        const piste = this._pistes[canal];
        this._arreterFondu(canal);
        const temps = this._duree(duree);
        if (temps === 0 || piste.gain === cible) {
            piste.gain = cible;
            this._appliquerVolume(canal);
            if (action) this._finFondu(canal, action);
            return;
        }
        piste.fondu = {
            depart: piste.gain, cible: cible, duree: temps, ecoule: 0, action: action
        };
        this["typeFondu" + this._suffixe(canal)] = cible === 0 ? "out" : "in";
        this._demarrerHorloge(canal);
    },

    _finFondu(canal, action) {
        const piste = this._pistes[canal];
        if (action === "changer") {
            const suivant = piste.suivant;
            piste.suivant = null;
            if (suivant) {
                this._jouerFond(canal, suivant.nom, suivant.mix, suivant.duree, true);
            }
        } else if (action === "arreter") {
            this._arreterFond(canal);
        } else if (action === "suspendre") {
            piste.lecture += 1;
            piste.intention = false;
            piste.pret = false;
            this[canal + "EnPause"] = false;
            this._arreterHorloge(canal);
            this[canal].pause();
        }
    },

    _jouerFond(canal, nom, volumeMix, duree, avecFondu) {
        const nomNettoye = this._nomFond(canal, nom);
        if (!nomNettoye) {
            this._arreterFond(canal);
            return;
        }
        const piste = this._pistes[canal];
        const audio = this[canal];
        const meme = this[canal + "Actuelle"] === nomNettoye && !audio.error;
        const suspendue = this._enPause || this[canal + "EnPause"];
        const gainDepart = meme && piste.intention ? piste.gain : 0;
        this._annulerChangement(canal);
        this._arreterFondu(canal);
        this._arreterHorloge(canal);
        piste.mixage = null;
        if (!meme) {
            piste.lecture += 1;
            piste.intention = false;
            piste.pret = false;
            audio.pause();
            audio.src = this.construireChemin(this.chemins[canal], nomNettoye);
            try { audio.currentTime = 0; } catch (_) { /* Média non chargé. */ }
            this[canal + "Actuelle"] = nomNettoye;
        }
        piste.intention = true;
        piste.bloque = false;
        piste.mix = this.normaliserVolumeMix(volumeMix, 1);
        this["volumeMix" + this._suffixe(canal)] = piste.mix;
        piste.gain = avecFondu ? gainDepart : 1;
        audio.loop = true;
        this[canal + "EnPause"] = !!suspendue;
        this._appliquerVolume(canal);
        if (avecFondu) this._commencerFondu(canal, 1, duree);
        if (!suspendue) this.lancerLecture(audio, nomNettoye);
    },

    _sortirFond(canal, duree, arreterCompletement) {
        const piste = this._pistes[canal];
        this._annulerChangement(canal);
        if (!this[canal + "Actuelle"]) {
            if (arreterCompletement) this._arreterFond(canal);
            return;
        }
        // Une piste bloquée avant lecture n'a pas de son à faire disparaître.
        if (!piste.intention || (piste.bloque && !this[canal + "EnPause"])) {
            this._finFondu(canal, arreterCompletement ? "arreter" : "suspendre");
            return;
        }
        this._commencerFondu(canal, 0, duree,
            arreterCompletement ? "arreter" : "suspendre");
    },

    _changerFond(canal, nom, duree, volumeMix) {
        const nomNettoye = this._nomFond(canal, nom);
        if (!nomNettoye) {
            this._sortirFond(canal, duree, true);
            return;
        }
        const piste = this._pistes[canal];
        const temps = this._duree(duree);
        const mix = this.normaliserVolumeMix(volumeMix, 1);
        this._annulerChangement(canal);
        if (this[canal + "Actuelle"] === nomNettoye && piste.intention &&
            !this[canal].error) {
            this._reglerMix(canal, mix, canal === "ambiance" ? temps : 0);
            if ((piste.fondu && piste.fondu.cible === 0) ||
                (!piste.fondu && piste.gain < 1)) {
                this._commencerFondu(canal, 1, temps);
            }
            return;
        }
        if (!this[canal + "Actuelle"] || !piste.intention || piste.bloque ||
            temps === 0 || (this[canal].paused && !this[canal + "EnPause"] &&
                !this._enPause)) {
            this._jouerFond(canal, nomNettoye, mix, temps, true);
            return;
        }
        piste.suivant = { nom: nomNettoye, mix: mix, duree: temps };
        this._commencerFondu(canal, 0, temps, "changer");
    },

    _arreterFond(canal) {
        const piste = this._pistes[canal];
        const audio = this[canal];
        this._annulerChangement(canal);
        piste.mixage = null;
        this._arreterFondu(canal);
        piste.lecture += 1;
        piste.intention = false;
        piste.pret = false;
        piste.bloque = false;
        piste.gain = 0;
        piste.mix = 1;
        this[canal + "EnPause"] = false;
        this[canal + "Actuelle"] = "";
        this["volumeMix" + this._suffixe(canal)] = 1;
        audio.pause();
        try { audio.currentTime = 0; } catch (_) { /* Média non chargé. */ }
        audio.removeAttribute("src");
        audio.load();
        this._appliquerVolume(canal);
    },

    _estNotification(nom) {
        const identifiant = nom.trim().toLowerCase()
            .replace(/\.(mp3|ogg|wav|m4a|aac|flac)$/i, "")
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .replace(/[\s_]+/g, "-");
        return this.sonsNotifications.has(identifiant);
    },

    _actualiserDucking() {
        const actif = this.ducking.actif && this._notificationsActives.size > 0;
        const cible = {
            musique: actif ? this.normaliserVolumeMix(this.ducking.musique, 0.85) : 1,
            ambiance: actif ? this.normaliserVolumeMix(this.ducking.ambiance, 0.75) : 1
        };
        if (cible.musique === this._cibleDuck.musique &&
            cible.ambiance === this._cibleDuck.ambiance) return;
        this._cibleDuck = cible;
        clearInterval(this._intervalleDuck);
        this._intervalleDuck = null;
        const depart = { ...this._duck };
        const debut = this._maintenant();
        const duree = this._duree(actif ? this.ducking.attaque : this.ducking.relache);
        const avancer = () => {
            const progression = duree === 0 ? 1 :
                Math.min(1, (this._maintenant() - debut) / duree);
            for (const canal of ["musique", "ambiance"]) {
                this._duck[canal] = depart[canal] +
                    (cible[canal] - depart[canal]) * progression;
                this._appliquerVolume(canal);
            }
            if (progression >= 1) {
                clearInterval(this._intervalleDuck);
                this._intervalleDuck = null;
            }
        };
        if (duree === 0) avancer();
        else this._intervalleDuck = setInterval(avancer, 20);
    }
};

audioManager.chargerVolumes();
audioManager.initialiser();