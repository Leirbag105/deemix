import fs from "fs";
import { configFolder } from "./deemixApp.js";

/*
 * Petit cache de la page Maj_mp3, enregistré dans le dossier de configuration de
 * deemix (et non dans le dossier de musique) :
 *  - l'ID Deezer de chaque artiste, pour ne pas le rechercher à chaque fois ;
 *  - les albums dont tous les morceaux sont déjà dans l'historique, pour ne pas
 *    redemander leur liste de morceaux à Deezer à chaque recherche.
 * Les albums sont réexaminés au bout de 30 jours.
 */

const CACHE_FILE = `${configFolder}maj-mp3-cache.json`;
const OWNED_ALBUM_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface CacheData {
	artistIds: Record<string, number>;
	ownedAlbums: Record<string, { time: number; artist: string }>;
}

let data: CacheData | null = null;
let dirty = false;

function load(): CacheData {
	if (data) return data;
	try {
		const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
		data = {
			artistIds: parsed?.artistIds ?? {},
			ownedAlbums: parsed?.ownedAlbums ?? {},
		};
	} catch {
		data = { artistIds: {}, ownedAlbums: {} };
	}
	return data;
}

export function getCachedArtistId(artistKey: string): number | undefined {
	return load().artistIds[artistKey];
}

export function setCachedArtistId(artistKey: string, id: number) {
	const cache = load();
	if (cache.artistIds[artistKey] === id) return;
	cache.artistIds[artistKey] = id;
	dirty = true;
}

export function isAlbumKnownOwned(albumId: number): boolean {
	const entry = load().ownedAlbums[String(albumId)];
	return Boolean(entry) && Date.now() - entry.time < OWNED_ALBUM_TTL_MS;
}

export function markAlbumOwned(albumId: number, artistKey: string) {
	load().ownedAlbums[String(albumId)] = { time: Date.now(), artist: artistKey };
	dirty = true;
}

/** À appeler quand des morceaux d'artistes sont retirés de l'historique. */
export function forgetOwnedAlbumsOf(artistKeys: string[]) {
	const cache = load();
	const keys = new Set(artistKeys);
	for (const [albumId, entry] of Object.entries(cache.ownedAlbums)) {
		if (keys.has(entry.artist)) {
			delete cache.ownedAlbums[albumId];
			dirty = true;
		}
	}
}

export function saveMajMp3Cache() {
	if (!dirty || !data) return;
	try {
		fs.mkdirSync(configFolder, { recursive: true });
		fs.writeFileSync(CACHE_FILE, JSON.stringify(data), "utf8");
		dirty = false;
	} catch (e) {
		console.warn("[maj-mp3-cache] écriture impossible :", e);
	}
}
