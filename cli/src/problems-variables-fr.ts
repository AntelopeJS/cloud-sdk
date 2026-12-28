import type { ProblemTexts } from "./problem-text.js";

/** Une variable que `env set` ou `env unset` ne peut pas prendre telle quelle. */
export const VARIABLES_FR: ProblemTexts = {
  invalid_variable_assignment: {
    title: "Variable invalide « {detail} »",
    reason:
      "Une variable se donne sous la forme CLE=valeur, avec une valeur non vide.",
    fixes: ["Passez-la ainsi : NEXT_PUBLIC_SITE_URL=https://shop.example"],
  },
  variable_name_missing: {
    title: "Aucune variable n’est nommée",
    fixes: [
      "Nommez la variable à supprimer : ajs-cloud env unset <service> <CLE>",
    ],
  },
  variable_value_missing: {
    title: "Aucune valeur pour {detail}",
    reason:
      "Avec le nom seul, la valeur se lit sur l’entrée standard, ou se demande dans un terminal.",
    fixes: [
      "Envoyez-la : ajs-cloud env set <service> {detail} < valeur.txt",
      "Ou donnez-la sur la ligne de commande, après {detail} et un signe égal",
    ],
  },
};
