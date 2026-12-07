import { Deezer } from "deezer-sdk";
import { utils } from "deemix";
import { sessionDZ } from "../../../deemixApp.js";
import { type ApiHandler } from "../../../types.js";

const path: ApiHandler["path"] = "/searchNewTracks";

const PAUSE_MS = 120; // petite pause entre deux appels, pour ne pas dépasser le quota de Deezer

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ID Deezer des artistes, gardé en mémoire tant que l'application tourne
const artistIdCache = new Map<string, number>();

interface HistoryArtistGroup {
	name: string;
	trackIds: string[];
}

async function resolveArtistId(
	dz: Deezer,
	artist: HistoryArtistGroup
): Promise<number | null> {
	const key = utils.normalizeArtistName(artist.name);
	const cached = artistIdCache.get(key);
	if (cached) return cached;

	// 1. L'artiste d'un morceau déjà téléchargé (le plus fiable)
	for (const trackId of artist.trackIds.slice(-3).reverse()) {
		try {
			const track: any = await dz.api.call(`track/${trackId}`);
			if (track?.artist?.id) {
				artistIdCache.set(key, track.artist.id);
				return track.artist.id;
			}
		} catch {
			// morceau retiré de Deezer : on essaie le suivant
		}
		await sleep(PAUSE_MS);
	}

	// 2. À défaut, recherche par nom exact
	try {
		const result: any = await dz.api.search_artist(`"${artist.name}"`, {
			limit: 5,
		});
		const match = result?.data?.find(
			(item: any) => utils.normalizeArtistName(item.name) === key
		);
		if (match?.id) {
			artistIdCache.set(key, match.id);
			return match.id;
		}
	} catch {
		// introuvable
	}

	return null;
}

// Cherche, pour les artistes choisis (paramètre "artists" : liste JSON de noms,
// 5 maximum par appel), les morceaux de leurs albums Deezer qui ne sont pas encore
// dans deemix-history.txt. Les artistes ignorés sont toujours exclus.
// Le client appelle cette route par petits lots pour afficher la progression.
const handler: ApiHandler["handler"] = async (req, res) => {
	if (!sessionDZ[req.session.id]) sessionDZ[req.session.id] = new Deezer();
	const dz = sessionDZ[req.session.id];
	const deemix = req.app.get("deemix");
	const downloadLocation: string = deemix.settings.downloadLocation;

	let requested: string[] = [];
	try {
		const parsed = JSON.parse(String(req.query.artists ?? "[]"));
		if (Array.isArray(parsed)) {
			requested = parsed.map((name) => String(name)).slice(0, 5);
		}
	} catch {
		requested = [];
	}

	const ignored = utils.getIgnoredArtists(downloadLocation);
	const historyIds = utils.getHistoryIds(downloadLocation);
	const entries = utils.readHistoryEntries(downloadLocation);
	const wanted = new Set(
		requested.map((name) => utils.normalizeArtistName(name))
	);

	// Artistes demandés (hors ignorés) et morceaux déjà possédés (artiste + titre)
	const groups = new Map<string, HistoryArtistGroup>();
	const ownedKeys = new Set<string>();
	for (const entry of entries) {
		if (!entry.artist) continue;
		ownedKeys.add(
			utils.simplifyText(entry.artist) + utils.simplifyText(entry.title)
		);
		const key = utils.normalizeArtistName(entry.artist);
		if (ignored.has(key) || !wanted.has(key)) continue;
		const group = groups.get(key) ?? { name: entry.artist, trackIds: [] };
		group.trackIds.push(entry.id);
		groups.set(key, group);
	}
	const chunk = [...groups.values()];

	const found: any[] = [];
	const seenAlbums = new Set<number>();
	const errors: string[] = [];

	for (const artist of chunk) {
		try {
			const artistId = await resolveArtistId(dz, artist);
			if (!artistId) {
				errors.push(artist.name);
				continue;
			}

			await sleep(PAUSE_MS);
			const albums: any = await dz.api.get_artist_albums(artistId, {
				limit: 100,
			});
			for (const album of albums?.data ?? []) {
				if (seenAlbums.has(album.id)) continue;
				seenAlbums.add(album.id);

				await sleep(PAUSE_MS);
				const albumTracks: any = await dz.api.get_album_tracks(album.id);
				const newTracks = (albumTracks?.data ?? [])
					.filter((track: any) => {
						const trackArtist = track.artist?.name ?? artist.name;
						return (
							!historyIds.has(String(track.id)) &&
							!ignored.has(utils.normalizeArtistName(trackArtist)) &&
							!ownedKeys.has(
								utils.simplifyText(trackArtist) + utils.simplifyText(track.title)
							)
						);
					})
					.map((track: any) => ({ id: track.id, title: track.title }));

				if (newTracks.length === 0) continue;

				found.push({
					artist: artist.name,
					albumId: album.id,
					albumTitle: album.title,
					releaseDate: album.release_date ?? "",
					link: `https://www.deezer.com/album/${album.id}`,
					tracks: newTracks,
				});
			}
		} catch (e: any) {
			console.warn(`[searchNewTracks] ${artist.name}: ${e?.message ?? e}`);
			errors.push(artist.name);
		}
		await sleep(PAUSE_MS);
	}

	res.send({ found, errors });
};

const apiHandler: ApiHandler = { path, handler };

export default apiHandler;
