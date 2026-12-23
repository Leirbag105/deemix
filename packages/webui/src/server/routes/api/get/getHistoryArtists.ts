import { statSync } from "fs";
import { type ApiHandler } from "../../../types.js";
import { utils } from "deemix";

const path: ApiHandler["path"] = "/getHistoryArtists";

// Liste des artistes présents dans deemix-history.txt (à la racine du dossier de téléchargement)
const handler: ApiHandler["handler"] = (req, res) => {
	const deemix = req.app.get("deemix");
	const downloadLocation: string = deemix.settings.downloadLocation;

	// Les artistes de "Artiste Ignoré.txt" ne sont pas proposés dans la liste
	const ignored = utils.getIgnoredArtists(downloadLocation);
	const artists = utils
		.getHistoryArtists(downloadLocation)
		.filter((artist) => !ignored.has(utils.normalizeArtistName(artist.name)));

	// Informations de diagnostic sur le fichier d'historique réellement utilisé
	const historyPath = utils.getHistoryPath(downloadLocation);
	let historyModified: string | null = null;
	let historyExists = false;
	try {
		historyModified = statSync(historyPath).mtime.toISOString();
		historyExists = true;
	} catch {
		historyExists = false;
	}

	res.send({
		historyPath,
		historyExists,
		historyModified,
		historyEntries: utils.readHistoryEntries(downloadLocation).length,
		historyError: utils.getLastHistoryError(),
		downloadLocation,
		historyFile: utils.HISTORY_FILENAME,
		artists,
	});
};

const apiHandler: ApiHandler = { path, handler };

export default apiHandler;
