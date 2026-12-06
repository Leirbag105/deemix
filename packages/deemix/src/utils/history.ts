import {
	appendFileSync,
	existsSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	rmdirSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from "fs";
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from "path";

/*
 * Historique des téléchargements (deemix-history.txt) et liste des artistes
 * ignorés (Artiste Ignoré.txt). Les deux fichiers sont à la racine du dossier
 * de téléchargement choisi dans les paramètres de deemix.
 *
 * Format d'une ligne de l'historique :
 *   ID | Artiste | Titre | chemin/relatif/du/fichier.mp3
 * Les anciennes lignes "ID | Artiste - Titre" (sans chemin) restent lisibles.
 */

export const HISTORY_FILENAME = "deemix-history.txt";
export const IGNORED_FILENAME = "Artiste Ignoré.txt";

const SEPARATOR = " | ";
const AUDIO_EXTENSIONS = new Set([
	".mp3",
	".flac",
	".m4a",
	".ogg",
	".wav",
	".aac",
]);

export interface HistoryEntry {
	id: string;
	artist: string;
	title: string;
	/** Chemin relatif au dossier de téléchargement ("" si inconnu) */
	path: string;
}

export interface HistoryArtist {
	name: string;
	count: number;
}

export interface RemoveFilesResult {
	deleted: number;
	foldersDeleted: number;
	notFound: number;
	removedHistoryLines: number;
}

export const getHistoryPath = (downloadLocation: string) =>
	resolve(downloadLocation, HISTORY_FILENAME);

export const getIgnoredPath = (downloadLocation: string) =>
	resolve(downloadLocation, IGNORED_FILENAME);

export const normalizeArtistName = (name: string) =>
	String(name ?? "")
		.normalize("NFC")
		.trim()
		.toLowerCase();

// Nom de fichier simplifié (sans accents, ponctuation ni espaces),
// pour retrouver un morceau malgré les caractères remplacés par deemix.
const simplify = (value: string) =>
	String(value ?? "")
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}]/gu, "");

export const simplifyText = simplify;

const cleanField = (value: string) =>
	String(value ?? "")
		.replaceAll(/[\r\n]+/g, " ")
		.replaceAll(SEPARATOR, " / ")
		.trim();

/* ------------------------------------------------------------------ */
/* Lecture de l'historique                                              */
/* ------------------------------------------------------------------ */

export function parseHistoryLine(line: string): HistoryEntry | null {
	const fields = line.split(SEPARATOR);
	const id = fields[0].trim();
	if (!id) return null;

	if (fields.length >= 3) {
		return {
			id,
			artist: fields[1].trim(),
			title: fields[2].trim(),
			path: (fields[3] ?? "").trim(),
		};
	}

	// Ancien format : "ID | Artiste - Titre"
	const rest = fields.slice(1).join(SEPARATOR);
	const index = rest.indexOf(" - ");
	return {
		id,
		artist: (index >= 0 ? rest.slice(0, index) : rest).trim(),
		title: index >= 0 ? rest.slice(index + 3).trim() : "",
		path: "",
	};
}

// Les IDs sont gardés en mémoire. Le fichier n'est relu que s'il a été
// modifié depuis (taille ou date), par exemple si l'utilisateur l'édite à la main.
interface Cached<T> {
	mtimeMs: number;
	size: number;
	value: T;
}

const historyCache = new Map<string, Cached<Set<string>>>();
const ignoredCache = new Map<string, Cached<Set<string>>>();

function readCached(
	cache: Map<string, Cached<Set<string>>>,
	filePath: string,
	parse: (content: string) => Set<string>
): Set<string> {
	try {
		const stat = statSync(filePath);
		const cached = cache.get(filePath);
		if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
			return cached.value;
		}
		const value = parse(readFileSync(filePath, "utf8"));
		cache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, value });
		return value;
	} catch {
		// Fichier absent ou illisible : liste vide
		cache.delete(filePath);
		return new Set<string>();
	}
}

// Met à jour la date/taille mémorisées après notre propre écriture,
// pour ne pas relire le fichier inutilement.
function refreshStamp(
	cache: Map<string, Cached<Set<string>>>,
	filePath: string,
	reload: () => void
) {
	try {
		const stat = statSync(filePath);
		const cached = cache.get(filePath);
		if (cached) {
			cached.mtimeMs = stat.mtimeMs;
			cached.size = stat.size;
		} else {
			reload();
		}
	} catch {
		cache.delete(filePath);
	}
}

export function getHistoryIds(downloadLocation: string): Set<string> {
	return readCached(historyCache, getHistoryPath(downloadLocation), (content) => {
		const ids = new Set<string>();
		for (const line of content.split(/\r?\n/)) {
			const id = line.split(SEPARATOR)[0].trim();
			if (id) ids.add(id);
		}
		return ids;
	});
}

export function isInHistory(downloadLocation: string, id: number | string) {
	return getHistoryIds(downloadLocation).has(String(id));
}

export function readHistoryEntries(downloadLocation: string): HistoryEntry[] {
	try {
		return readFileSync(getHistoryPath(downloadLocation), "utf8")
			.split(/\r?\n/)
			.map(parseHistoryLine)
			.filter((entry): entry is HistoryEntry => entry !== null);
	} catch {
		return [];
	}
}

/** Liste des artistes présents dans l'historique, triés par nom. */
export function getHistoryArtists(downloadLocation: string): HistoryArtist[] {
	const artists = new Map<string, HistoryArtist>();
	for (const entry of readHistoryEntries(downloadLocation)) {
		if (!entry.artist) continue;
		const key = normalizeArtistName(entry.artist);
		const existing = artists.get(key);
		if (existing) existing.count += 1;
		else artists.set(key, { name: entry.artist, count: 1 });
	}
	return [...artists.values()].sort((a, b) =>
		a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
	);
}

/* ------------------------------------------------------------------ */
/* Écriture de l'historique                                             */
/* ------------------------------------------------------------------ */

/**
 * Ajoute un morceau à l'historique (sans doublon).
 * Le chemin n'est enregistré que s'il se trouve bien dans le dossier de téléchargement.
 */
export function appendHistoryEntry(
	downloadLocation: string,
	entry: { id: number | string; artist: string; title: string; filePath?: string }
) {
	const historyPath = getHistoryPath(downloadLocation);
	const ids = getHistoryIds(downloadLocation);
	const id = String(entry.id);
	if (ids.has(id)) return;

	let relativePath = "";
	if (entry.filePath) {
		const rel = relative(resolve(downloadLocation), resolve(entry.filePath));
		if (rel && !rel.startsWith("..") && !isAbsolute(rel)) relativePath = rel;
	}

	appendFileSync(
		historyPath,
		[id, cleanField(entry.artist), cleanField(entry.title), cleanField(relativePath)].join(
			SEPARATOR
		) + "\n",
		"utf8"
	);
	ids.add(id);
	refreshStamp(historyCache, historyPath, () => getHistoryIds(downloadLocation));
}

/* ------------------------------------------------------------------ */
/* Artistes ignorés                                                     */
/* ------------------------------------------------------------------ */

/** Noms (en minuscules) des artistes présents dans "Artiste Ignoré.txt". */
export function getIgnoredArtists(downloadLocation: string): Set<string> {
	return readCached(ignoredCache, getIgnoredPath(downloadLocation), (content) => {
		const names = new Set<string>();
		for (const line of content.split(/\r?\n/)) {
			const name = normalizeArtistName(line);
			if (name) names.add(name);
		}
		return names;
	});
}

export function isArtistIgnored(downloadLocation: string, artist: string) {
	const name = normalizeArtistName(artist);
	return name !== "" && getIgnoredArtists(downloadLocation).has(name);
}

/** Ajoute des artistes à "Artiste Ignoré.txt" (sans doublon). Retourne ceux ajoutés. */
export function addIgnoredArtists(
	downloadLocation: string,
	artists: string[]
): string[] {
	const ignoredPath = getIgnoredPath(downloadLocation);
	const known = getIgnoredArtists(downloadLocation);
	const added: string[] = [];

	for (const artist of artists) {
		const name = cleanField(artist);
		const key = normalizeArtistName(name);
		if (!key || known.has(key)) continue;
		known.add(key);
		added.push(name);
	}

	if (added.length > 0) {
		// Si le fichier existe sans retour à la ligne final, on en ajoute un
		let prefix = "";
		if (existsSync(ignoredPath)) {
			const content = readFileSync(ignoredPath, "utf8");
			if (content.length > 0 && !content.endsWith("\n")) prefix = "\n";
		}
		appendFileSync(ignoredPath, prefix + added.join("\n") + "\n", "utf8");
		refreshStamp(ignoredCache, ignoredPath, () => getIgnoredArtists(downloadLocation));
	}

	return added;
}

/* ------------------------------------------------------------------ */
/* Suppression des morceaux d'artistes ignorés                          */
/* ------------------------------------------------------------------ */

function isInside(root: string, target: string) {
	const rootWithSep = root.endsWith(sep) ? root : root + sep;
	return target.startsWith(rootWithSep);
}

// Index des fichiers audio du dossier (nom simplifié -> chemins), pour les
// anciennes lignes d'historique qui n'ont pas de chemin enregistré.
function indexAudioFiles(root: string) {
	const index = new Map<string, string[]>();
	const walk = (folder: string) => {
		let items;
		try {
			items = readdirSync(folder, { withFileTypes: true });
		} catch {
			return;
		}
		for (const item of items) {
			const fullPath = resolve(folder, item.name);
			if (item.isDirectory()) {
				walk(fullPath);
			} else if (AUDIO_EXTENSIONS.has(extname(item.name).toLowerCase())) {
				const key = simplify(basename(item.name, extname(item.name)));
				if (!key) continue;
				const list = index.get(key) ?? [];
				list.push(fullPath);
				index.set(key, list);
			}
		}
	};
	walk(root);
	return index;
}

const folderMatchesArtist = (folderName: string, artist: string) => {
	const wantedName = simplify(artist);
	return wantedName !== "" && simplify(folderName) === wantedName;
};

// Dossier de l'artiste parmi les dossiers qui contiennent le fichier
// (le plus haut dont le nom correspond à l'artiste), ou null.
function findArtistFolder(root: string, filePath: string, artist: string) {
	const rel = relative(root, dirname(filePath));
	if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
	const parts = rel.split(sep);
	for (let i = 0; i < parts.length; i++) {
		if (folderMatchesArtist(parts[i], artist)) {
			return resolve(root, ...parts.slice(0, i + 1));
		}
	}
	return null;
}

function removeEmptyParents(root: string, startFolder: string) {
	let folder = startFolder;
	while (folder !== root && isInside(root, folder)) {
		try {
			if (readdirSync(folder).length > 0) return;
			rmdirSync(folder);
		} catch {
			return;
		}
		folder = dirname(folder);
	}
}

/**
 * Supprime du dossier de téléchargement les morceaux des artistes donnés ainsi que
 * leur dossier (avec tout son contenu : albums, pochettes...),
 * puis retire leurs lignes de deemix-history.txt (ainsi, si l'artiste est un jour
 * retiré de la liste des ignorés, ses morceaux pourront être retéléchargés).
 * Rien n'est jamais supprimé en dehors du dossier de téléchargement.
 */
export function deleteTracksOfArtists(
	downloadLocation: string,
	artists: string[]
): RemoveFilesResult {
	const result: RemoveFilesResult = {
		deleted: 0,
		foldersDeleted: 0,
		notFound: 0,
		removedHistoryLines: 0,
	};
	const root = resolve(downloadLocation);
	const wanted = new Set(artists.map(normalizeArtistName).filter(Boolean));
	if (wanted.size === 0) return result;

	const historyPath = getHistoryPath(downloadLocation);
	if (!existsSync(historyPath)) return result;

	const lines = readFileSync(historyPath, "utf8").split(/\r?\n/);
	const keptLines: string[] = [];
	const targets: HistoryEntry[] = [];

	for (const line of lines) {
		const entry = parseHistoryLine(line);
		if (entry && wanted.has(normalizeArtistName(entry.artist))) {
			targets.push(entry);
		} else {
			keptLines.push(line);
		}
	}

	let audioIndex: Map<string, string[]> | null = null;
	const alreadyDeleted = new Set<string>();
	const artistFolders = new Set<string>();
	const missingEntries: HistoryEntry[] = [];

	for (const entry of targets) {
		const candidates: string[] = [];

		if (entry.path) {
			candidates.push(resolve(root, entry.path));
		} else {
			audioIndex ??= indexAudioFiles(root);
			const key = simplify(entry.artist) + simplify(entry.title);
			if (key) candidates.push(...(audioIndex.get(key) ?? []));
		}

		let deletedOne = false;
		for (const file of candidates) {
			if (!isInside(root, file) || alreadyDeleted.has(file)) continue;
			const artistFolder = findArtistFolder(root, file, entry.artist);
			if (artistFolder) artistFolders.add(artistFolder);
			try {
				if (!statSync(file).isFile()) continue;
				unlinkSync(file);
				alreadyDeleted.add(file);
				removeEmptyParents(root, dirname(file));
				deletedOne = true;
			} catch {
				// fichier absent ou verrouillé : on continue
			}
		}

		if (deletedOne) result.deleted += 1;
		else missingEntries.push(entry);
	}

	// Dossiers des artistes : ceux repérés via les chemins des morceaux,
	// et les dossiers de premier niveau portant le nom de l'artiste.
	try {
		for (const item of readdirSync(root, { withFileTypes: true })) {
			if (!item.isDirectory()) continue;
			if (artists.some((artist) => folderMatchesArtist(item.name, artist))) {
				artistFolders.add(resolve(root, item.name));
			}
		}
	} catch {
		// dossier illisible : on garde seulement ceux repérés via l'historique
	}

	const removedFolders: string[] = [];
	for (const folder of [...artistFolders].sort((a, b) => a.length - b.length)) {
		if (folder === root || !isInside(root, folder) || !existsSync(folder)) continue;
		try {
			rmSync(folder, { recursive: true, force: true });
			removedFolders.push(folder);
			result.foldersDeleted += 1;
			removeEmptyParents(root, dirname(folder));
		} catch {
			// dossier verrouillé : on continue
		}
	}

	// Un morceau introuvable seul, mais dont le dossier d'artiste a été supprimé,
	// est considéré comme supprimé.
	for (const entry of missingEntries) {
		const removedWithFolder = removedFolders.some((folder) =>
			folderMatchesArtist(basename(folder), entry.artist)
		);
		if (removedWithFolder) result.deleted += 1;
		else result.notFound += 1;
	}

	// Réécriture de l'historique sans les lignes des artistes ignorés
	// (écriture dans un fichier temporaire puis remplacement, pour éviter toute perte)
	const temporaryPath = `${historyPath}.tmp`;
	const content = keptLines.join("\n");
	writeFileSync(temporaryPath, content, "utf8");
	renameSync(temporaryPath, historyPath);
	historyCache.delete(historyPath);
	result.removedHistoryLines = targets.length;

	return result;
}
