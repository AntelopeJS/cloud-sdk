import type { ProblemTexts } from "./problem-text.js";

/** Une association que le CLI ne suit pas : elle sort de son dossier, ne nomme aucun service, ou est celle d’un autre. */
export const LINK_FR: ProblemTexts = {
  project_link_outside: {
    title: "L’association {detail} mène hors du dossier du projet",
    reason:
      "Le CLI lit et écrit l’association d’un projet dans son dossier seulement.",
    fixes: [
      "Remplacez-la par un vrai dossier .antelope et un vrai fichier, puis lancez ajs-cloud link <projet>",
    ],
  },
  project_link_empty: {
    title: "L’association .antelope/cloud.json ne nomme aucun service",
    reason: "Il n’y a rien à déployer.",
    fixes: ["Lancez ajs-cloud link <projet> --service <nom>=<chemin>"],
  },
  project_link_foreign: {
    title:
      "Un autre utilisateur de cette machine a associé {detail} à un projet",
    reason:
      "Depuis un dossier situé plus bas, le CLI ne suit qu’une association qui est la vôtre.",
    fixes: [
      "Si ce projet est aussi le vôtre, lancez la commande depuis {detail}",
      "Pour déployer ce dossier seul, lancez ajs-cloud deploy --project <nom>",
    ],
  },
};
