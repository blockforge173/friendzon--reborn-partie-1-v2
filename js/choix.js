"use strict";

/*=========================================================
    FRIENDZONÉ REBORN
    choix.js
=========================================================*/

const choixManager = {

    conteneur: null,
    popup: null,
    boutonOuverture: null,
    verrouille: false,


    /*=====================================================
        INITIALISATION
    =====================================================*/

    initialiser() {

        this.conteneur =
            document.getElementById("choix");

        this.popup =
            document.getElementById("popupChoix");


        if (!this.conteneur) {

            console.error(
                "choix.js : l'élément #choix est introuvable."
            );

        }


        if (!this.popup) {

            console.error(
                "choix.js : l'élément #popupChoix est introuvable."
            );

        }

    },


    /*=====================================================
        AFFICHER LES CHOIX

        IMPORTANT :

        Les choix sont préparés immédiatement,
        mais la popup ne s'ouvre plus automatiquement.

        Le joueur doit cliquer sur le bouton
        "Faire un choix".
    =====================================================*/

    afficher(listeChoix) {

        if (
            !this.conteneur ||
            !this.popup
        ) {

            this.initialiser();

        }


        if (!this.conteneur) {

            return;

        }


        this.vider();


        if (
            !Array.isArray(listeChoix) ||
            listeChoix.length === 0
        ) {

            this.fermerPopup();
            this.supprimerBoutonOuverture();

            return;

        }


        /*
            Préparer les choix dans la popup,
            sans encore l'afficher.
        */

        listeChoix.forEach(
            (choix, index) => {

                this.creerBouton(
                    choix,
                    index
                );

            }
        );


        /*
            Au lieu d'ouvrir directement la popup,
            on propose au joueur de l'ouvrir.
        */

        this.creerBoutonOuverture();

    },


    /*=====================================================
        CRÉER LE BOUTON "FAIRE UN CHOIX"
    =====================================================*/

    creerBoutonOuverture() {

        /*
            Supprime un éventuel ancien bouton.
        */

        this.supprimerBoutonOuverture();


        const conversation =
            document.getElementById(
                "conversation"
            );


        if (!conversation) {

            console.error(
                "choix.js : l'élément #conversation est introuvable."
            );

            return;

        }


        const bouton =
            document.createElement(
                "button"
            );


        bouton.type =
            "button";

        bouton.id =
            "bouton-ouvrir-choix";

        bouton.classList.add(
            "bouton-ouvrir-choix"
        );

        bouton.textContent =
            "Faire un choix";


        bouton.setAttribute(
            "aria-haspopup",
            "dialog"
        );


        /*
            Clic du joueur.

            C'est seulement ici que la popup
            contenant les choix est ouverte.
        */

        bouton.addEventListener(
            "click",
            () => {

                this.ouvrirPopup();

            }
        );


        conversation.appendChild(
            bouton
        );


        this.boutonOuverture =
            bouton;

    },


    /*=====================================================
        SUPPRIMER LE BOUTON "FAIRE UN CHOIX"
    =====================================================*/

    supprimerBoutonOuverture() {

        if (
            this.boutonOuverture &&
            this.boutonOuverture.parentNode
        ) {

            this.boutonOuverture.remove();

        }


        /*
            Sécurité supplémentaire si la référence
            JavaScript a été perdue.
        */

        const ancienBouton =
            document.getElementById(
                "bouton-ouvrir-choix"
            );


        if (ancienBouton) {

            ancienBouton.remove();

        }


        this.boutonOuverture =
            null;

    },


    /*=====================================================
        CRÉER UN BOUTON DE CHOIX
    =====================================================*/

    creerBouton(
        choix,
        index
    ) {

        if (!choix) {

            return;

        }


        const bouton =
            document.createElement("button");


        bouton.type = "button";

        bouton.classList.add("choix");

        bouton.textContent =
            choix.texte ||
            "Continuer";


        /*
            Classe visuelle facultative
        */

        if (choix.classe) {

            bouton.classList.add(
                choix.classe
            );

        }


        /*
            Choix verrouillé
        */

        if (choix.verrouille) {

            bouton.classList.add(
                "locked"
            );

            bouton.setAttribute(
                "aria-disabled",
                "true"
            );

        }


        /*
            Animation d'apparition
        */

        bouton.style.animationDelay =
            `${index * 100}ms`;


        /*
            Clic
        */

        bouton.addEventListener(
            "click",
            () => {

                this.gererClic(
                    choix,
                    bouton
                );

            }
        );


        this.conteneur.appendChild(
            bouton
        );

    },


    /*=====================================================
        GÉRER LE CLIC
    =====================================================*/

    gererClic(
        choix,
        bouton
    ) {

        /*
            Empêche plusieurs clics rapides
        */

        if (this.verrouille) {

            return;

        }


        /*
            Choix verrouillé
        */

        if (choix.verrouille) {

            if (
                typeof dialogueManager !==
                "undefined"
            ) {

                dialogueManager.notification(

                    choix.messageVerrouille ||

                    "Ce choix n'est pas encore disponible."

                );

            }

            return;

        }


        this.verrouille = true;


        this.selectionner(
            bouton
        );


        /*
            Son de clic
        */

        if (
            typeof audioManager !==
            "undefined"
        ) {

            audioManager.jouerSon(

                choix.sonClic ||
                "click",

                choix.volumeClic ??
                0.4

            );

        }


        /*
            Traitement par le moteur
        */

        if (
            typeof moteur !==
            "undefined" &&

            typeof moteur.traiterChoix ===
            "function"
        ) {

            moteur.traiterChoix(
                choix
            );

        }
        else {

            console.error(
                "choix.js : moteur.traiterChoix() est introuvable."
            );

            this.verrouille = false;

        }

    },


    /*=====================================================
        SÉLECTIONNER UN CHOIX
    =====================================================*/

    selectionner(
        boutonSelectionne
    ) {

        if (!this.conteneur) {

            return;

        }


        const boutons =

            this.conteneur
                .querySelectorAll(
                    "button"
                );


        boutons.forEach(
            bouton => {

                bouton.disabled = true;

            }
        );


        if (boutonSelectionne) {

            boutonSelectionne
                .classList.add(
                    "selection"
                );

        }


        /*
            Le choix est maintenant effectué :
            le bouton "Faire un choix" n'a plus
            de raison d'être.
        */

        this.supprimerBoutonOuverture();


        this.fermerPopup();

        this.conteneur.innerHTML = "";

    },


    /*=====================================================
        OUVRIR LA POPUP
    =====================================================*/

    ouvrirPopup() {

        if (!this.popup) {

            return;

        }


        this.popup.classList.add(
            "ouverte"
        );

        this.popup.setAttribute(
            "aria-hidden",
            "false"
        );

    },


    /*=====================================================
        FERMER LA POPUP
    =====================================================*/

    fermerPopup() {

        if (!this.popup) {

            return;

        }


        this.popup.classList.remove(
            "ouverte"
        );

        this.popup.setAttribute(
            "aria-hidden",
            "true"
        );

    },


    /*=====================================================
        VIDER LES CHOIX
    =====================================================*/

    vider() {

        if (!this.conteneur) {

            return;

        }


        this.conteneur.innerHTML = "";

        this.verrouille = false;

        this.fermerPopup();

        this.supprimerBoutonOuverture();

    },


    /*=====================================================
        DÉSACTIVER LES CHOIX
    =====================================================*/

    desactiver() {

        if (!this.conteneur) {

            return;

        }


        this.verrouille = true;


        this.conteneur
            .querySelectorAll(
                "button"
            )
            .forEach(
                bouton => {

                    bouton.disabled = true;

                }
            );


        if (this.boutonOuverture) {

            this.boutonOuverture.disabled =
                true;

        }

    },


    /*=====================================================
        RÉACTIVER LES CHOIX
    =====================================================*/

    activer() {

        if (!this.conteneur) {

            return;

        }


        this.verrouille = false;


        this.conteneur
            .querySelectorAll(
                "button:not(.locked)"
            )
            .forEach(
                bouton => {

                    bouton.disabled = false;

                }
            );


        if (this.boutonOuverture) {

            this.boutonOuverture.disabled =
                false;

        }

    }

};


/*=========================================================
    INITIALISATION AUTOMATIQUE
=========================================================*/

window.addEventListener(
    "DOMContentLoaded",
    () => {

        choixManager.initialiser();

    }
);