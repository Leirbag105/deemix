interface NavItem {
	name: string;
	routerName: string;
	icon: string;
	label?: string;
	/** Texte affiché tel quel (non traduit) */
	rawLabel?: string;
}

export const mainNavItems: NavItem[] = [
	{
		name: "home",
		routerName: "Home",
		icon: "home",
		label: "sidebar.home",
	},
	{
		name: "search",
		routerName: "Search",
		icon: "search",
		label: "sidebar.search",
	},
	{
		name: "favorites",
		routerName: "Favorites",
		icon: "star",
		label: "sidebar.favorites",
	},
	{
		name: "majMp3",
		routerName: "MajMp3",
		icon: "library_music",
		rawLabel: "Maj_mp3",
	},
	{
		name: "charts",
		routerName: "Charts",
		icon: "show_chart",
		label: "sidebar.charts",
	},
	{
		name: "settings",
		routerName: "Settings",
		icon: "settings",
		label: "sidebar.settings",
	},
	{
		name: "about",
		routerName: "About",
		icon: "info",
		label: "sidebar.about",
	},
];
