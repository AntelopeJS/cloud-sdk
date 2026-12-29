import type { ProblemTexts } from "./problem-text.js";

const REDEPLOYER = "Relancez ajs-cloud deploy";
const AUTRE_REVISION =
  "Lancez ajs-cloud revisions <service> pour voir les révisions que rollback accepte";

/** Refus d’un déploiement ou d’un retour arrière, dont certains en sont la cause d’échec. */
export const DEPLOYMENT_FR: ProblemTexts = {
  "api.unknownService": {
    title: "La plateforme ne vous trouve aucun service de ce nom",
    reason:
      "Il n’existe plus, ou votre rôle ne permet pas cette opération sur lui.",
    fixes: [
      "Lancez ajs-cloud status pour lister les services du projet",
      "Ou demandez à un administrateur de l’espace de travail le droit de le modifier",
    ],
  },
  "api.libraryPackage": {
    title:
      "{name} est un paquet publié pour d’autres projets, pas une application",
    reason: "Il n’a rien à lancer.",
    fixes: [
      "Déployez le dossier de l’application qui l’utilise",
      "Ou ajoutez un Dockerfile, ou un script start à package.json",
    ],
  },
  "api.missingPort": {
    title: "Le service n’a pas de port",
    reason:
      "La plateforme a besoin du port sur lequel l’app écoute pour la déployer.",
    fixes: [
      "Définissez son port dans la console, puis relancez ajs-cloud deploy",
    ],
  },
  "api.notAnUploadSource": {
    title: "Ce service n’accepte pas d’envoi",
    reason: "Il se déploie depuis son dépôt ou son image.",
    fixes: ["Déployez-le depuis la console, ou changez-y sa source"],
  },
  "api.buildQuotaExhausted": {
    title: "Le quota mensuel de build est épuisé",
    reason:
      "Les nouveaux builds attendent le prochain cycle ou un changement de forfait ; les services en cours continuent.",
    fixes: ["Changez de forfait dans la console"],
  },
  "api.appNameTaken": {
    title: "La plateforme a déjà une application de ce nom",
    fixes: ["Donnez un autre nom au service ou au projet"],
  },
  "api.infraRejected": {
    title: "La plateforme ne peut pas exécuter ce déploiement en l’état",
    reason: "Son image, le forfait ou un réglage du service ne le permet pas.",
    fixes: ["Vérifiez le service dans la console"],
  },
  "api.buildRefused": {
    title: "La plateforme de build a refusé ce build",
    fixes: [REDEPLOYER, "Ou contactez le support si cela se reproduit"],
  },
  "api.buildTimedOut": {
    title: "La plateforme de build est restée injoignable pendant 15 minutes",
    reason: "Le build a été abandonné : redéployez.",
    fixes: [REDEPLOYER],
  },
  "api.buildLost": {
    title: "La plateforme de build a perdu la trace de ce build",
    reason: "Son résultat est inconnu et rien n’a été déployé : redéployez.",
    fixes: [REDEPLOYER],
  },
  "api.buildInterrupted": {
    title: "La plateforme a été interrompue avant de lancer ce build",
    reason: "Rien n’a été déployé : redéployez.",
    fixes: [REDEPLOYER],
  },
  "api.changeInterrupted": {
    title: "La plateforme a été interrompue pendant ce changement",
    reason:
      "Il n’a peut-être pas été appliqué : vérifiez la version et les réglages du service, puis réessayez.",
  },
  "api.imageNotDeployed": {
    title:
      "Le build a réussi, mais la plateforme n’a pas pu déployer son image",
    reason: "Votre code n’est pas en cause : redéployez.",
    fixes: [REDEPLOYER],
  },
  "api.revisionNotFound": {
    title: "Le service n’a pas cette révision",
    fixes: [AUTRE_REVISION],
  },
  "api.revisionIsCurrent": {
    title: "Le service exécute déjà cette révision, ou y passe",
    fixes: [AUTRE_REVISION],
  },
  "api.revisionNotReplayable": {
    title: "Cette révision ne peut pas être déployée à nouveau",
    reason: "La plateforme n’a pas enregistré sa version d’image ou son port.",
    fixes: [AUTRE_REVISION],
  },
  "api.variableValueTooLong": {
    title: "La valeur de {key} est trop longue",
    fixes: ["Donnez-lui une valeur plus courte"],
  },
};
