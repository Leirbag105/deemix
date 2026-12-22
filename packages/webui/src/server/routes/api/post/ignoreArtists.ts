import { forgetOwnedAlbumsOf, saveMajMp3Cache } from "../../../majMp3Cache.js";
import { type ApiHandler } from "../../../types.js";
import { utils } from "deemix";

const path: ApiHandler["path"] = "/ignoreArtists";

export interface IgnoreArtistsData {
	artists: string[];
}

// 1. Ajoute les artistes cochés dans "Artiste Ignoré.txt"
// 2. Supprime leurs morceaux et leur dossier du dossier de téléchargement
const handler: ApiHandler["handler"] = async (req, res) => {
	const deemix = req.app.get("deemix");
	const downloadLocation: string = deemix.settings.downloadLocation;
	const { artists }: IgnoreArtistsData = req.body ?? {};

	if (!Array.isArray(artists) || artists.length === 0) {
		res.send({ result: false, error: "noArtists" });
		return;
	}

	try {
		const names = artists.map((name) => String(name));
		const added = utils.addIgnoredArtists(downloadLocation, names);
		const files = await utils.deleteTracksOfArtists(downloadLocation, names);

		// Leurs morceaux ne sont plus dans l'historique : les albums mémorisés
		// comme "déjà possédés" pour ces artistes doivent être réexaminés
		forgetOwnedAlbumsOf(names.map((name) => utils.normalizeArtistName(name)));
		saveMajMp3Cache();

		res.send({
			result: true,
			ignored: added.length,
			deleted: files.deleted,
			foldersDeleted: files.foldersDeleted,
			notFound: files.notFound,
			removedHistoryLines: files.removedHistoryLines,
			ignoredFile: utils.IGNORED_FILENAME,
		});
	} catch (e: any) {
		res.send({ result: false, error: e?.message ?? "unknown" });
	}
};

const apiHandler: ApiHandler = { path, handler };

export default apiHandler;
