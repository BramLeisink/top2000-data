import fs from 'fs/promises';

function getLatestPosition(positions) {
    const years = Object.keys(positions).map(Number).sort((a, b) => b - a);
    return years[0];
}

function mergePositions(positions1, positions2) {
    return { ...positions1, ...positions2 };
}

function mergeSongs(song1, song2) {
    const latestYear1 = getLatestPosition(song1.positions);
    const latestYear2 = getLatestPosition(song2.positions);

    const [newer, older] = latestYear1 >= latestYear2 ? [song1, song2] : [song2, song1];

    const mergedPositions = mergePositions(older.positions, newer.positions);

    return {
        ...newer,
        positions: mergedPositions
    };
}

async function mergeDuplicates() {
    console.log('Loading songs.json...');

    const data = await fs.readFile('data/songs.json', 'utf-8');
    const songs = JSON.parse(data);

    console.log(`Loaded ${songs.length} songs`);

    const byGeniusId = new Map();
    const byHistoryUrl = new Map();
    const byDetailUrl = new Map();

    for (const song of songs) {
        const geniusId = song.external?.genius?.id;
        const historyUrl = song.external?.top2000?.historyUrl;
        const detailUrl = song.external?.top2000?.detailUrl;

        if (geniusId) {
            if (!byGeniusId.has(geniusId)) {
                byGeniusId.set(geniusId, []);
            }
            byGeniusId.get(geniusId).push(song);
        }

        if (historyUrl) {
            if (!byHistoryUrl.has(historyUrl)) {
                byHistoryUrl.set(historyUrl, []);
            }
            byHistoryUrl.get(historyUrl).push(song);
        }

        if (detailUrl) {
            if (!byDetailUrl.has(detailUrl)) {
                byDetailUrl.set(detailUrl, []);
            }
            byDetailUrl.get(detailUrl).push(song);
        }
    }

    const processedSongs = new Set();
    const mergedSongs = [];
    let duplicatesFound = 0;

    for (const song of songs) {
        if (processedSongs.has(song)) continue;

        const matches = new Set([song]);

        const geniusId = song.external?.genius?.id;
        const historyUrl = song.external?.top2000?.historyUrl;
        const detailUrl = song.external?.top2000?.detailUrl;

        if (geniusId) {
            byGeniusId.get(geniusId)?.forEach(s => matches.add(s));
        }
        if (historyUrl) {
            byHistoryUrl.get(historyUrl)?.forEach(s => matches.add(s));
        }
        if (detailUrl) {
            byDetailUrl.get(detailUrl)?.forEach(s => matches.add(s));
        }

        matches.forEach(s => processedSongs.add(s));

        if (matches.size > 1) {
            console.log(`\nMerging ${matches.size} duplicates:`);
            matches.forEach(s => {
                console.log(`  - ${s.artist} - ${s.title} (${getLatestPosition(s.positions)})`);
            });

            duplicatesFound += matches.size - 1;

            let merged = null;
            for (const matchedSong of matches) {
                if (!merged) {
                    merged = matchedSong;
                } else {
                    merged = mergeSongs(merged, matchedSong);
                }
            }

            mergedSongs.push(merged);
        } else {
            mergedSongs.push(song);
        }
    }

    console.log(`\n✓ Merging complete`);
    console.log(`Original songs: ${songs.length}`);
    console.log(`Duplicates found: ${duplicatesFound}`);
    console.log(`Final songs: ${mergedSongs.length}`);

    await fs.writeFile('data/songs.json', JSON.stringify(mergedSongs, null, 2));
    console.log('\n✓ Saved to data/songs.json');
}

mergeDuplicates().catch(error => {
    console.error('\nError:', error);
    process.exit(1);
});