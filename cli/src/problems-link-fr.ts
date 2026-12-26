import type { ProblemTexts } from "./problem-text.js";

/** Une association que le CLI ne suit pas : elle sort de son dossier, ou est celle d’un autre. */
export const LINK_FR: ProblemTexts = {
  project_link_outside: {
    title: "L’association {detail} mène hors du dossier du projet",
    reason:
      "Le CLI lit et écrit l’association d’un projet dans son dossier seulement.",
    fixes: [
      "Remplacez-la par un vrai dossier .antelope et un vrai fichier, puis lancez ajs-cloud link <projet>",
    ],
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
