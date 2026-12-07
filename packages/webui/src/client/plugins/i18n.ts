import { watch } from "vue";
import { createI18n } from "vue-i18n";

import { locales } from "@/lang";

// Langue mémorisée lors d'une précédente session (anglais si aucune ou inconnue)
let storedLocale: string | null = null;
try {
	storedLocale = localStorage.getItem("locale");
} catch {
	storedLocale = null;
}
const DEFAULT_LANG =
	storedLocale && storedLocale in locales ? storedLocale : "en";

document.querySelector("html").setAttribute("lang", DEFAULT_LANG);

const i18n = createI18n({
	legacy: false,
	locale: DEFAULT_LANG,
	fallbackLocale: "en",
	messages: locales,
	pluralizationRules: {
		/**
		 * @param {number}	choice 					A choice index given by the input to $tc: `$tc('path.to.rule', choiceIndex)`
		 * @returns 				A final choice index to select plural word by
		 */
		ru(choice /*, choicesLength */) {
			const n = Math.abs(choice) % 100;
			const n1 = n % 10;

			if (n > 10 && n < 20) {
				return 2;
			}

			if (n1 > 1 && n1 < 5) {
				return 1;
			}

			if (n1 === 1) {
				return 0;
			}

			return 2;
		},
	},
});

// Mémorise la langue choisie dans les paramètres pour le prochain lancement
watch(i18n.global.locale, (newLocale) => {
	try {
		localStorage.setItem("locale", newLocale);
	} catch {
		// stockage indisponible : la langue ne sera simplement pas mémorisée
	}
	document.querySelector("html")?.setAttribute("lang", newLocale);
});

export default i18n;
