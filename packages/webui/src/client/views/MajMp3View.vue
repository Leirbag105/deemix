<script setup lang="ts">
import { fetchData, postToServer } from "@/utils/api-utils";
import { sendAddToQueue } from "@/utils/downloads";
import { toast } from "@/utils/toasts";
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";

interface HistoryArtist {
	name: string;
	count: number;
	ignored: boolean;
}

interface NewAlbum {
	artist: string;
	albumId: number;
	albumTitle: string;
	releaseDate: string;
	link: string;
	tracks: { id: number; title: string }[];
}

const { t } = useI18n();

const artists = ref<HistoryArtist[]>([]);
const downloadLocation = ref("");
const historyInfo = ref<{
	path: string;
	exists: boolean;
	entries: number;
	modified: string | null;
	error: string | null;
}>({ path: "", exists: false, entries: 0, modified: null, error: null });
const isLoading = ref(true);
const isWorking = ref(false);
const isConfirming = ref(false);
const filter = ref("");
const selected = ref<Set<string>>(new Set());

// Les artistes déjà ignorés (fichier édité à la main) ne sont plus sélectionnables
const visibleArtists = computed(() => {
	const text = filter.value.trim().toLowerCase();
	return artists.value.filter(
		(artist) => !text || artist.name.toLowerCase().includes(text)
	);
});

const selectedCount = computed(() => selected.value.size);

const selectedTracksCount = computed(() =>
	artists.value
		.filter((artist) => selected.value.has(artist.name))
		.reduce((total, artist) => total + artist.count, 0)
);

async function loadArtists() {
	isLoading.value = true;
	try {
		const data = await fetchData("getHistoryArtists");
		artists.value = data.artists ?? [];
		downloadLocation.value = data.downloadLocation ?? "";
		historyInfo.value = {
			path: data.historyPath ?? "",
			exists: Boolean(data.historyExists),
			entries: data.historyEntries ?? 0,
			modified: data.historyModified ?? null,
			error: data.historyError ?? null,
		};
		// On ne garde cochés que les artistes encore présents
		const names = new Set<string>(artists.value.map((artist) => artist.name));
		selected.value = new Set(
			[...selected.value].filter((name) => names.has(name))
		);
	} catch (error) {
		console.error(error);
		toast(t("majMp3.error"), "error");
	} finally {
		isLoading.value = false;
	}
}

function toggleArtist(artist: HistoryArtist) {
	if (artist.ignored) return;
	const next = new Set(selected.value);
	if (next.has(artist.name)) next.delete(artist.name);
	else next.add(artist.name);
	selected.value = next;
	isConfirming.value = false;
}

function selectVisible() {
	const next = new Set(selected.value);
	for (const artist of visibleArtists.value) {
		if (!artist.ignored) next.add(artist.name);
	}
	selected.value = next;
	isConfirming.value = false;
}

function clearSelection() {
	selected.value = new Set();
	isConfirming.value = false;
}

async function ignoreSelected() {
	if (selected.value.size === 0 || isWorking.value) return;
	isWorking.value = true;

	try {
		const result = await postToServer("ignoreArtists", {
			artists: [...selected.value],
		});

		if (!result?.result) {
			toast(t("majMp3.error"), "error");
			return;
		}

		toast(
			t("majMp3.done", {
				ignored: result.ignored,
				deleted: result.deleted,
				folders: result.foldersDeleted ?? 0,
			}),
			"done"
		);
		if (result.notFound > 0) {
			toast(t("majMp3.notFound", { count: result.notFound }), "warning");
		}

		selected.value = new Set();
		isConfirming.value = false;
		await loadArtists();
	} finally {
		isWorking.value = false;
	}
}

// --- Recherche de nouveautés sur Deezer ---
const isSearching = ref(false);
const searchDone = ref(false);
const searchStopped = ref(false);
const searchProgress = ref(0);
const searchTotal = ref(0);
const searchErrors = ref<string[]>([]);
const newAlbums = ref<NewAlbum[]>([]);
const selectedAlbums = ref<Set<number>>(new Set());
let stopRequested = false;

async function searchNewTracks() {
	if (isSearching.value || selected.value.size === 0) return;
	isSearching.value = true;
	searchDone.value = false;
	searchStopped.value = false;
	stopRequested = false;
	newAlbums.value = [];
	selectedAlbums.value = new Set();
	searchErrors.value = [];
	searchProgress.value = 0;

	// Artistes cochés au moment du lancement, traités par petits lots
	const names = [...selected.value];
	searchTotal.value = names.length;
	const batchSize = 2;

	try {
		for (let i = 0; i < names.length && !stopRequested; i += batchSize) {
			const batch = names.slice(i, i + batchSize);
			const data = await fetchData("searchNewTracks", {
				artists: JSON.stringify(batch),
			});

			const known = new Set(newAlbums.value.map((album) => album.albumId));
			const added = (data.found ?? []).filter(
				(album: NewAlbum) => !known.has(album.albumId)
			);
			newAlbums.value = [...newAlbums.value, ...added].sort((a, b) =>
				b.releaseDate.localeCompare(a.releaseDate)
			);
			searchErrors.value = [...searchErrors.value, ...(data.errors ?? [])];
			searchProgress.value = Math.min(i + batch.length, names.length);
		}
		searchStopped.value = stopRequested;
		searchDone.value = true;
	} catch (error) {
		console.error(error);
		toast(t("majMp3.error"), "error");
	} finally {
		isSearching.value = false;
	}
}

function stopSearch() {
	stopRequested = true;
}

function toggleAlbum(album: NewAlbum) {
	const next = new Set(selectedAlbums.value);
	if (next.has(album.albumId)) next.delete(album.albumId);
	else next.add(album.albumId);
	selectedAlbums.value = next;
}

function selectAllAlbums() {
	selectedAlbums.value = new Set(newAlbums.value.map((album) => album.albumId));
}

function clearAlbums() {
	selectedAlbums.value = new Set();
}

function downloadSelectedAlbums() {
	const links = newAlbums.value
		.filter((album) => selectedAlbums.value.has(album.albumId))
		.map((album) => album.link);
	if (links.length === 0) return;

	sendAddToQueue(links.join(";"));
	toast(t("majMp3.addedToQueue", { count: links.length }), "done");
	selectedAlbums.value = new Set();
}

onMounted(loadArtists);
</script>

<template>
	<div>
		<h1 class="mb-4 text-5xl">{{ t("majMp3.title") }}</h1>
		<p class="mb-1">{{ t("majMp3.intro") }}</p>
		<p v-if="downloadLocation" class="mb-6 text-sm opacity-70">
			{{ t("majMp3.folder", { path: downloadLocation }) }}
		</p>

		<p v-if="historyInfo.path" class="mb-1 text-sm opacity-70">
			{{
				historyInfo.exists
					? t("majMp3.historyInfo", {
							path: historyInfo.path,
							count: historyInfo.entries,
							date: historyInfo.modified
								? new Date(historyInfo.modified).toLocaleString()
								: "-",
						})
					: t("majMp3.historyMissing", { path: historyInfo.path })
			}}
		</p>
		<p v-if="historyInfo.error" class="mb-1 text-sm text-red-400">
			{{ t("majMp3.historyError", { error: historyInfo.error }) }}
		</p>

		<div v-if="isLoading">{{ t("majMp3.loading") }}</div>

		<div v-else-if="artists.length === 0">{{ t("majMp3.empty") }}</div>

		<template v-else>
			<div class="mb-4 flex flex-wrap items-center gap-2">
				<input
					v-model="filter"
					type="text"
					class="w-64"
					:placeholder="t('majMp3.filter')"
				/>
				<button class="btn btn-flat" type="button" @click="selectVisible">
					{{ t("majMp3.selectAll") }}
				</button>
				<button
					class="btn btn-flat"
					type="button"
					:disabled="selectedCount === 0"
					@click="clearSelection"
				>
					{{ t("majMp3.clear") }}
				</button>
				<span class="ml-2 opacity-70">
					{{ t("majMp3.selected", { count: selectedCount }) }}
				</span>
			</div>

			<ul class="mb-6 max-h-[55vh] overflow-y-auto" aria-label="artists">
				<li v-for="artist in visibleArtists" :key="artist.name">
					<label
						class="hover:bg-panels-bg flex cursor-pointer items-center gap-3 rounded px-2 py-1"
						:class="{ 'cursor-not-allowed opacity-50': artist.ignored }"
					>
						<input
							type="checkbox"
							class="accent-primary h-4 w-4"
							:checked="selected.has(artist.name)"
							:disabled="artist.ignored"
							@change="toggleArtist(artist)"
						/>
						<span>{{ artist.name }}</span>
						<span class="text-sm opacity-60">
							({{ t("majMp3.tracks", { count: artist.count }) }})
						</span>
						<span v-if="artist.ignored" class="text-sm">
							- {{ t("majMp3.alreadyIgnored") }}
						</span>
					</label>
				</li>
			</ul>

			<div v-if="!isConfirming">
				<button
					class="btn btn-primary"
					type="button"
					:disabled="selectedCount === 0 || isWorking"
					@click="isConfirming = true"
				>
					{{ t("majMp3.ignoreButton") }}
				</button>
				<button
					class="btn btn-primary ml-2"
					type="button"
					:disabled="selectedCount === 0 || isSearching"
					@click="searchNewTracks"
				>
					{{ t("majMp3.searchButton") }}
				</button>
			</div>

			<div
				v-else
				class="bg-panels-bg max-w-2xl rounded p-4"
				role="alertdialog"
				aria-live="polite"
			>
				<p class="mb-1 font-bold">
					{{ t("majMp3.confirmTitle") }}
				</p>
				<p class="mb-4">
					{{
						t("majMp3.confirmText", {
							count: selectedCount,
							tracks: selectedTracksCount,
						})
					}}
				</p>
				<button
					class="btn btn-primary mr-2"
					type="button"
					:disabled="isWorking"
					@click="ignoreSelected"
				>
					{{ t("majMp3.confirm") }}
				</button>
				<button
					class="btn btn-flat"
					type="button"
					:disabled="isWorking"
					@click="isConfirming = false"
				>
					{{ t("majMp3.cancel") }}
				</button>
			</div>

			<section v-if="isSearching || searchDone" class="mt-10">
				<h2 class="mb-2 text-3xl">{{ t("majMp3.newTitle") }}</h2>

				<div v-if="isSearching" class="mb-4">
					<button class="btn btn-flat" type="button" @click="stopSearch">
						{{ t("majMp3.stop") }}
					</button>
				</div>

				<p v-if="isSearching" class="mb-3" aria-live="polite">
					{{
						t("majMp3.searching", {
							done: searchProgress,
							total: searchTotal,
						})
					}}
				</p>
				<p v-else-if="searchDone" class="mb-3" aria-live="polite">
					{{
						t(searchStopped ? "majMp3.searchStopped" : "majMp3.searchFinished", {
							count: newAlbums.length,
						})
					}}
				</p>
				<p v-if="searchErrors.length > 0 && !isSearching" class="mb-3 text-sm opacity-70">
					{{ t("majMp3.searchErrors", { count: searchErrors.length }) }}
				</p>

				<p v-if="searchDone && newAlbums.length === 0">
					{{ t("majMp3.noNew") }}
				</p>

				<template v-if="newAlbums.length > 0">
					<div class="mb-3 flex flex-wrap items-center gap-2">
						<button class="btn btn-flat" type="button" @click="selectAllAlbums">
							{{ t("majMp3.selectAllAlbums") }}
						</button>
						<button
							class="btn btn-flat"
							type="button"
							:disabled="selectedAlbums.size === 0"
							@click="clearAlbums"
						>
							{{ t("majMp3.clear") }}
						</button>
						<span class="ml-2 opacity-70">
							{{ t("majMp3.albumsSelected", { count: selectedAlbums.size }) }}
						</span>
					</div>

					<ul class="mb-4 max-h-[55vh] overflow-y-auto" aria-label="new albums">
						<li v-for="album in newAlbums" :key="album.albumId">
							<label
								class="hover:bg-panels-bg flex cursor-pointer items-start gap-3 rounded px-2 py-1"
							>
								<input
									type="checkbox"
									class="accent-primary mt-1 h-4 w-4"
									:checked="selectedAlbums.has(album.albumId)"
									@change="toggleAlbum(album)"
								/>
								<span>
									<span>{{ album.artist }} - {{ album.albumTitle }}</span>
									<span class="text-sm opacity-60">
										({{ album.releaseDate }},
										{{ t("majMp3.newTracks", { count: album.tracks.length }) }})
									</span>
									<span class="block text-sm opacity-60">
										{{ album.tracks.map((track) => track.title).join(" · ") }}
									</span>
								</span>
							</label>
						</li>
					</ul>

					<button
						class="btn btn-primary"
						type="button"
						:disabled="selectedAlbums.size === 0"
						@click="downloadSelectedAlbums"
					>
						{{ t("majMp3.downloadButton") }}
					</button>
				</template>
			</section>
		</template>
	</div>
</template>
