import { type ApiHandler } from "../../../types.js";
import { utils } from "deemix";

const path: ApiHandler["path"] = "/getHistoryArtists";

// Liste des artistes présents dans deemix-history.txt (à la racine du dossier de téléchargement)
const handler: ApiHandler["handler"] = (req, res) => {
	const deemix = req.app.get("deemix");
	const downloadLocation: string = deemix.settings.downloadLocation;

	const ignored = utils.getIgnoredArtists(downloadLocation);
	const artists = utils.getHistoryArtists(downloadLocation).map((artist) => ({
		...artist,
		ignored: ignored.has(utils.normalizeArtistName(artist.name)),
	}));

	res.send({
		downloadLocation,
		historyFile: utils.HISTORY_FILENAME,
		artists,
	});
};

const apiHandler: ApiHandler = { path, handler };

export default apiHandler;
