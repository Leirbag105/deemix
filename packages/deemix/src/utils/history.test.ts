import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
	addIgnoredArtists,
	appendHistoryEntry,
	deleteTracksOfArtists,
	getHistoryArtists,
	getHistoryPath,
	getIgnoredArtists,
	getIgnoredPath,
	isArtistIgnored,
	isInHistory,
	isOwnedByTitle,
	ownedKey,
	parseHistoryLine,
	readHistoryEntries,
} from "./history.js";

let dir: string;

const makeFile = (relativePath: string) => {
	const fullPath = join(dir, relativePath);
	mkdirSync(join(fullPath, ".."), { recursive: true });
	writeFileSync(fullPath, "x");
	return fullPath;
};

const addTrack = (id: number, artist: string, title: string, file = "") =>
	appendHistoryEntry(dir, {
		id,
		artist,
		title,
		filePath: file ? join(dir, file) : undefined,
	});

const historyText = () => readFileSync(getHistoryPath(dir), "utf8");

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "deemix-history-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("parseHistoryLine", () => {
	it("lit le format ID | Artiste | Titre | chemin", () => {
		expect(parseHistoryLine("12 | Queen | Bohemian Rhapsody | Queen/Song.mp3")).toEqual({
			id: "12",
			artist: "Queen",
			title: "Bohemian Rhapsody",
			path: "Queen/Song.mp3",
		});
	});

	it("lit l'ancien format ID | Artiste - Titre", () => {
		expect(parseHistoryLine("9 | Jay-Z - 99 Problems")).toEqual({
			id: "9",
			artist: "Jay-Z",
			title: "99 Problems",
			path: "",
		});
	});

	it("ignore les lignes vides", () => {
		expect(parseHistoryLine("")).toBeNull();
		expect(parseHistoryLine("   ")).toBeNull();
	});
});

describe("historique", () => {
	it("enregistre un morceau et le retrouve par son ID", () => {
		addTrack(1, "Daft Punk", "Around", "Daft Punk/Around.mp3");

		expect(isInHistory(dir, 1)).toBe(true);
		expect(isInHistory(dir, 2)).toBe(false);
		expect(historyText()).toBe("1 | Daft Punk | Around | Daft Punk/Around.mp3\n");
	});

	it("n'écrit pas deux fois le même ID", () => {
		addTrack(1, "Daft Punk", "Around");
		addTrack(1, "Daft Punk", "Around");

		expect(historyText().split("\n").filter(Boolean)).toHaveLength(1);
	});

	it("n'enregistre pas un chemin situé hors du dossier de téléchargement", () => {
		appendHistoryEntry(dir, {
			id: 1,
			artist: "A",
			title: "B",
			filePath: join(tmpdir(), "ailleurs", "B.mp3"),
		});

		expect(readHistoryEntries(dir)[0].path).toBe("");
	});

	it("reconnaît un morceau déjà possédé sous un autre ID (artiste + titre)", () => {
		addTrack(1, "Daft Punk", "One More Time");

		expect(isOwnedByTitle(dir, "daft punk", "One More Time!")).toBe(true);
		expect(isOwnedByTitle(dir, "Daft Punk", "Around")).toBe(false);
		expect(ownedKey("", "Titre")).toBe("");
	});

	it("prend en compte une modification manuelle du fichier", () => {
		addTrack(1, "A", "Un");
		addTrack(2, "A", "Deux");
		expect(isInHistory(dir, 2)).toBe(true);

		writeFileSync(getHistoryPath(dir), "1 | A | Un | \n");

		expect(isInHistory(dir, 2)).toBe(false);
		expect(isInHistory(dir, 1)).toBe(true);
	});

	it("liste les artistes triés, sans doublon de casse", () => {
		addTrack(1, "queen", "A");
		addTrack(2, "Queen", "B");
		addTrack(3, "ABBA", "C");

		expect(getHistoryArtists(dir)).toEqual([
			{ name: "ABBA", count: 1 },
			{ name: "queen", count: 2 },
		]);
	});
});

describe("artistes ignorés", () => {
	it("ajoute les artistes sans doublon et sans tenir compte de la casse", () => {
		const added = addIgnoredArtists(dir, ["Daft Punk", "daft punk", "Queen"]);

		expect(added).toEqual(["Daft Punk", "Queen"]);
		expect(readFileSync(getIgnoredPath(dir), "utf8")).toBe("Daft Punk\nQueen\n");
		expect(isArtistIgnored(dir, "QUEEN")).toBe(true);
		expect(isArtistIgnored(dir, "ABBA")).toBe(false);
		expect(getIgnoredArtists(dir).has("queen")).toBe(true);
	});

	it("ajoute un retour à la ligne si le fichier n'en a pas à la fin", () => {
		writeFileSync(getIgnoredPath(dir), "Queen");

		addIgnoredArtists(dir, ["ABBA"]);

		expect(readFileSync(getIgnoredPath(dir), "utf8")).toBe("Queen\nABBA\n");
	});
});

describe("deleteTracksOfArtists", () => {
	it("supprime les morceaux, le dossier de l'artiste et ses lignes d'historique", async () => {
		const song = makeFile("Daft Punk/Discovery/One More Time.mp3");
		makeFile("Daft Punk/Discovery/cover.jpg");
		makeFile("Queen/Bohemian Rhapsody.mp3");
		appendHistoryEntry(dir, { id: 1, artist: "Daft Punk", title: "One More Time", filePath: song });
		addTrack(2, "Queen", "Bohemian Rhapsody", "Queen/Bohemian Rhapsody.mp3");

		const result = await deleteTracksOfArtists(dir, ["Daft Punk"]);

		expect(result.deleted).toBe(1);
		expect(result.removedHistoryLines).toBe(1);
		expect(existsSync(join(dir, "Daft Punk"))).toBe(false);
		expect(existsSync(join(dir, "Queen", "Bohemian Rhapsody.mp3"))).toBe(true);
		expect(isInHistory(dir, 1)).toBe(false);
		expect(isInHistory(dir, 2)).toBe(true);
	});

	it("retrouve les morceaux des anciennes lignes sans chemin", async () => {
		makeFile("Old/Jay-Z - 99 Problems.mp3");
		makeFile("Other/Jay-Z - Keep.mp3");
		writeFileSync(getHistoryPath(dir), "9 | Jay-Z - 99 Problems\n");

		const result = await deleteTracksOfArtists(dir, ["Jay-Z"]);

		expect(result.deleted).toBe(1);
		expect(existsSync(join(dir, "Old"))).toBe(false);
		expect(existsSync(join(dir, "Other", "Jay-Z - Keep.mp3"))).toBe(true);
	});

	it("supprime un dossier d'artiste imbriqué", async () => {
		makeFile("Mix/Jay-Z/99 Problems.mp3");
		makeFile("Mix/Jay-Z/folder.jpg");
		makeFile("Mix/Other/Song.mp3");
		addTrack(1, "Jay-Z", "99 Problems", "Mix/Jay-Z/99 Problems.mp3");

		await deleteTracksOfArtists(dir, ["Jay-Z"]);

		expect(existsSync(join(dir, "Mix", "Jay-Z"))).toBe(false);
		expect(existsSync(join(dir, "Mix", "Other", "Song.mp3"))).toBe(true);
	});

	it("ne supprime jamais un fichier en dehors du dossier de téléchargement", async () => {
		const outside = mkdtempSync(join(tmpdir(), "deemix-outside-"));
		writeFileSync(join(outside, "secret.mp3"), "x");
		writeFileSync(
			getHistoryPath(dir),
			`1 | Queen | Song | ../${outside.split(/[\\/]/).pop()}/secret.mp3\n`
		);

		await deleteTracksOfArtists(dir, ["Queen"]);

		expect(existsSync(join(outside, "secret.mp3"))).toBe(true);
		rmSync(outside, { recursive: true, force: true });
	});

	it("ne fait rien sans historique ni artiste", async () => {
		expect((await deleteTracksOfArtists(dir, ["Queen"])).deleted).toBe(0);
		expect((await deleteTracksOfArtists(dir, [])).deleted).toBe(0);
	});
});
