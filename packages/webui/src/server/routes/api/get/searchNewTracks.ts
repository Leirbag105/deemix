import { Deezer } from "deezer-sdk";
import { utils } from "deemix";
import { sessionDZ } from "../../../deemixApp.js";
import {
	getCachedArtistId,
	isAlbumKnownOwned,
	markAlbumOwned,
	saveMajMp3Cache,
	setCachedArtistId,
} from "../../../majMp3Cache.js";
import { type ApiHandler } from "../../../types.js";

const path: ApiHandler["path"] = "/searchNewTracks";

const PAUSE_MS = 120; // petite pause entre deux appels, pour ne pas dépasser le quota de Deezer

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface HistoryArtistGroup {
	name: string;
	trackIds: string[];
}

async function resolveArtistId(
	dz: Deezer,
	artist: HistoryArtistGroup
): Promise<number | null> {
	const key = utils.normalizeArtistName(artist.name);
	const cached = getCachedArtistId(key);
	if (cached) return cached;

	// 1. L'artiste d'un morceau déjà téléchargé (le plus fiable)
	for (const trackId of artist.trackIds.slice(-3).reverse()) {
		try {
			const track: any = await dz.api.call(`track/${trackId}`);
			if (track?.artist?.id) {
				setCachedArtistId(key, track.artist.id);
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
			setCachedArtistId(key, match.id);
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
// Le client appelle cette route par petits lots pour afficher la progression ;
// les artistes d'un même lot sont traités en parallèle.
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
	const ownedKeys = utils.getOwnedKeys(downloadLocation);
	const wanted = new Set(
		requested.map((name) => utils.normalizeArtistName(name))
	);

	// Artistes demandés (hors ignorés), avec leurs morceaux de l'historique
	const groups = new Map<string, HistoryArtistGroup>();
	for (const entry of utils.readHistoryEntries(downloadLocation)) {
		if (!entry.artist) continue;
		const key = utils.normalizeArtistName(entry.artist);
		if (ignored.has(key) || !wanted.has(key)) continue;
		const group = groups.get(key) ?? { name: entry.artist, trackIds: [] };
		group.trackIds.push(entry.id);
		groups.set(key, group);
	}

	const found: any[] = [];
	const seenAlbums = new Set<number>();
	const errors: string[] = [];

	const processArtist = async (artist: HistoryArtistGroup) => {
		const artistKey = utils.normalizeArtistName(artist.name);
		try {
			const artistId = await resolveArtistId(dz, artist);
			if (!artistId) {
				errors.push(artist.name);
				return;
			}

			await sleep(PAUSE_MS);
			const albums: any = await dz.api.get_artist_albums(artistId, {
				limit: 100,
			});

			for (const album of albums?.data ?? []) {
				if (seenAlbums.has(album.id)) continue;
				seenAlbums.add(album.id);

				// Album dont tous les morceaux sont déjà possédés (vérifié récemment)
				if (isAlbumKnownOwned(album.id)) continue;

				await sleep(PAUSE_MS);
				const albumTracks: any = await dz.api.get_album_tracks(album.id);
				const tracks: any[] = albumTracks?.data ?? [];

				const isOwned = (track: any) =>
					historyIds.has(String(track.id)) ||
					ownedKeys.has(
						utils.ownedKey(track.artist?.name ?? artist.name, track.title)
					);

				const newTracks = tracks
					.filter((track) => {
						const trackArtist = track.artist?.name ?? artist.name;
						return (
							!isOwned(track) &&
							!ignored.has(utils.normalizeArtistName(trackArtist))
						);
					})
					.map((track) => ({ id: track.id, title: track.title }));

				if (newTracks.length === 0) {
					// Rien de nouveau : on mémorise l'album seulement si tous ses
					// morceaux sont possédés (pas simplement ceux d'artistes ignorés)
					if (tracks.length > 0 && tracks.every(isOwned)) {
						markAlbumOwned(album.id, artistKey);
					}
					continue;
				}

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
	};

	await Promise.all([...groups.values()].map(processArtist));
	saveMajMp3Cache();

	res.send({ found, errors });
};

const apiHandler: ApiHandler = { path, handler };

export default apiHandler;
