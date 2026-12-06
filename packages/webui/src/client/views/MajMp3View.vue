<script setup lang="ts">
import { fetchData, postToServer } from "@/utils/api-utils";
import { toast } from "@/utils/toasts";
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";

interface HistoryArtist {
	name: string;
	count: number;
	ignored: boolean;
}

const { t } = useI18n();

const artists = ref<HistoryArtist[]>([]);
const downloadLocation = ref("");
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

onMounted(loadArtists);
</script>

<template>
	<div>
		<h1 class="mb-4 text-5xl">{{ t("majMp3.title") }}</h1>
		<p class="mb-1">{{ t("majMp3.intro") }}</p>
		<p v-if="downloadLocation" class="mb-6 text-sm opacity-70">
			{{ t("majMp3.folder", { path: downloadLocation }) }}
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
		</template>
	</div>
</template>
