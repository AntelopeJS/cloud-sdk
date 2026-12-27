import type { ProblemText, ProblemTexts } from "./problem-text.js";

const CLOUDIGNORE_FIX =
  "Listez ce dont le build n’a pas besoin dans un .cloudignore, comme les sorties de build ou les données de test";
const UPGRADE_FIX = "Ou changez de forfait dans la console";
const ARCHIVE_TOO_LARGE: ProblemText = {
  title: "L’archive dépasse 95 Mio",
  fixes: [CLOUDIGNORE_FIX],
};

/** Un dossier qui dépasse les bornes d’un envoi, avant ou après l’envoi. */
export const SOURCE_FR: ProblemTexts = {
  dockerfile_left_out: {
    title: "L’envoi laisse de côté le Dockerfile « {detail} »",
    reason:
      "C’est un fichier .env, il se trouve dans .git, node_modules ou .antelope, ou le .cloudignore le liste.",
    fixes: [
      "Indiquez un autre Dockerfile : ajs-cloud link <projet> --service <nom>=<chemin> --dockerfile <nom>=<chemin>",
      "Ou reprenez-le avec une ligne ! à la fin du .cloudignore, comme !frontend.Dockerfile",
    ],
  },
  dockerfile_missing: {
    title: "Aucun Dockerfile « {detail} » dans le dossier de service",
    reason: "Le lien du projet .antelope/cloud.json le nomme.",
    fixes: [
      "Indiquez un autre Dockerfile : ajs-cloud link <projet> --service <nom>=<chemin> --dockerfile <nom>=<chemin>",
    ],
  },
  service_path_missing: {
    title: "Aucun dossier « {detail} » dans le projet",
    reason: "Le lien du projet .antelope/cloud.json le nomme.",
    fixes: [
      "Indiquez le dossier où se trouve le service : ajs-cloud link <projet> --service <nom>=<chemin>",
    ],
  },
  service_path_left_out: {
    title: "L’envoi laisse de côté le dossier de service « {detail} »",
    reason:
      "C’est un dossier .git, node_modules ou .antelope, ou il se trouve dans l’un d’eux : aucun envoi ne les contient.",
    fixes: [
      "Indiquez le dossier des sources de l’app, comme apps/api : ajs-cloud link <projet> --service <nom>=<chemin>",
    ],
  },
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
  "api.archiveTooLarge": {
    title: "L’envoi dépasse la taille que l’API accepte",
    fixes: [CLOUDIGNORE_FIX],
  },
  "api.uploadLimit": {
    title: "Cet envoi dépasse la taille que le forfait autorise",
    fixes: [CLOUDIGNORE_FIX, UPGRADE_FIX],
  },
  "api.uploadOverLimit": {
    title:
      "Cet envoi dépasse {limit}, le maximum qu’un déploiement peut envoyer",
    fixes: [CLOUDIGNORE_FIX, UPGRADE_FIX],
  },
  "api.invalidUpload": {
    title: "L’API n’a pas pu lire l’envoi",
    reason: "Rien n’a été déployé.",
    fixes: [
      "Relancez ajs-cloud deploy",
      "Si l’échec se répète, vérifiez qu’aucun proxy entre cette machine et l’API ne réécrit la requête",
    ],
  },
};
