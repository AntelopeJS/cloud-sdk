import type { ProblemTexts } from "./problem-text.js";

/** Refus d’un envoi : ceux de l’API, et celui du CLI sur son `--message`. */
export const UPLOAD_FR: ProblemTexts = {
  "api.monorepoUploadUnsupported": {
    title: "Ce dossier est la racine d’un monorepo",
    reason: "Il ne dit pas quelle application construire et lancer.",
    fixes: [
      "Associez le service au dossier de l’application : ajs-cloud link <projet> --service <nom>=apps/web",
      "Ou ajoutez à la racine de ce dossier un Dockerfile qui construit et lance l’application",
    ],
  },
  "api.workspaceDependenciesUploadUnsupported": {
    title:
      "Cette application installe des paquets de son dépôt : {dependencies}",
    reason:
      "Un envoi du seul dossier de l’application ne peut pas les résoudre.",
    fixes: [
      "Associez le service au dossier racine du dépôt, avec un Dockerfile qui installe depuis là et lance cette application : ajs-cloud link <projet> --service <nom>=. --dockerfile <nom>=<chemin>",
    ],
  },
  "api.expandedUploadTooLarge": {
    title:
      "Une fois décompressé, ce dossier dépasse {limit} ou {files} fichiers",
    reason: "C’est le maximum qu’une source peut contenir.",
    fixes: [
      "Listez ce dont le build n’a pas besoin dans un .cloudignore, comme les sorties de build ou les données de test",
    ],
  },
  "api.uploadsBusy": {
    title: "La plateforme prépare déjà d’autres envois",
    reason: "Rien n’a été déployé.",
    fixes: ["Relancez ajs-cloud deploy dans une minute"],
  },
  "api.uploadStalled": {
    title: "L’envoi n’a plus transmis de données pendant 30 secondes",
    reason: "La plateforme l’a abandonné. Rien n’a été déployé.",
    fixes: ["Vérifiez la connexion réseau, puis relancez ajs-cloud deploy"],
  },
  "api.deployRight": {
    title: "Votre rôle ne permet pas de déployer ce service",
    reason:
      "Vous voyez son projet, mais déployer demande le droit de déploiement.",
    fixes: [
      "Demandez à un propriétaire ou administrateur de l’espace de travail un rôle qui déploie sur ce projet",
    ],
  },
  invalid_upload_message: {
    title: "--message invalide",
    reason:
      "Décrivez cette version en une ligne de 200 caractères au plus, sans caractère de contrôle.",
    fixes: ['Passez-le ainsi : -m "Corrige les liens du pied de page"'],
  },
};
