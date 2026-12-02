import type { ProblemText, ProblemTexts } from "./problem-text.js";

const CLOUDIGNORE_FIX =
  "Listez ce dont le build n’a pas besoin dans un .cloudignore, comme les sorties de build ou les données de test";
const ARCHIVE_TOO_LARGE: ProblemText = {
  title: "L’archive dépasse 95 Mio",
  fixes: [CLOUDIGNORE_FIX],
};

/** Un dossier qui dépasse les bornes d’un envoi, avant ou après l’envoi. */
export const SOURCE_FR: ProblemTexts = {
  source_too_many_files: {
    title: "Trop de fichiers : le dossier en contient {detail}",
    reason: "Une source contient au plus 100 000 fichiers.",
    fixes: [CLOUDIGNORE_FIX],
  },
  source_too_large: {
    title: "Dossier trop volumineux : ses fichiers font {detail}",
    reason: "Une source fait au plus 1 Gio une fois décompressée.",
    fixes: [CLOUDIGNORE_FIX],
  },
  source_archive_too_large: {
    ...ARCHIVE_TOO_LARGE,
    reason: "Compressé, le dossier fait {detail}.",
  },
  "api.archiveTooLarge": ARCHIVE_TOO_LARGE,
  "api.uploadLimit": {
    title: "Cet envoi dépasse la taille que le forfait autorise",
    fixes: [CLOUDIGNORE_FIX, "Ou changez de forfait dans la console"],
  },
};
