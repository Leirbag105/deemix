const makers = [
	{
		name: "@electron-forge/maker-squirrel",
		config: {},
	},
	{
		name: "@electron-forge/maker-zip",
		config: {},
	},
	{
		name: "@electron-forge/maker-deb",
		config: {
			options: {
				name: "deemix",
				productName: "Deemix",
				section: "sound",
				icon: "./build/icon.ico",
				categories: ["Audio"],
			},
		},
	},
];

export default {
	packagerConfig: {
		name: "Deemix",
		asar: true,
		prune: false,
		ignore: [
			/^\/node_modules/,
			/^\/out/,
			/^\/src/,
			/^\/public/,
			/^\/scripts/,
			/^\/.gitignore/,
			/^\/forge.config.js/,
			/^\/tsconfig.json/,
		],
		icon: "./build/icon.ico",
		executableName: "deemix-gui",
	},
	rebuildConfig: {},
	// Sous Windows, seul l'installateur (Setup.exe) est fabriqué : le zip et le .deb sont inutiles
	makers:
		process.platform === "win32"
			? makers.filter((maker) => maker.name === "@electron-forge/maker-squirrel")
			: makers,
	plugins: [
		{
			name: "@electron-forge/plugin-auto-unpack-natives",
			config: {},
		},
	],
};
