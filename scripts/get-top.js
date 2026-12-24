/**
 * file: process_data.js
 * Run this with: node process_data.js
 * Ensure your source file is at 'data/songs.json'
 */

import fs from 'fs/promises';

const INPUT_FILE = 'data/songs.json';
const OUTPUT_FILE = 'data/top2000_subset.json'; // Adjust path to your svelte project
const TOP_THRESHOLD = 20; // We only care about songs that ever reached this high

async function processData() {
    try {
        console.log(`Loading ${INPUT_FILE}...`);
        const rawData = await fs.readFile(INPUT_FILE, 'utf-8');
        const allSongs = JSON.parse(rawData);

        // Filter: Keep song if it EVER appeared in the Top X
        const filteredSongs = allSongs.filter(song => {
            if (!song.positions) return false;
            const ranks = Object.values(song.positions);
            return ranks.some(rank => rank <= TOP_THRESHOLD);
        });

        // Minify and structure for frontend
        // We only need the positions for the years we display (e.g., 1999-2025)
        const minified = filteredSongs.map(song => {
            return {
                id: song.external?.genius?.id || `${song.artist}-${song.title}`.replace(/\s+/g, '-'),
                artist: song.artist,
                title: song.title,
                // Keep all positions so we can show where they fall off to
                positions: song.positions
            };
        });

        // Sort by "All time greatest" (simple heuristic: sum of ranks, lower is better)
        // This helps us assign consistent colors or z-index
        minified.sort((a, b) => {
            const sumA = Object.values(a.positions).reduce((acc, val) => acc + val, 0);
            const sumB = Object.values(b.positions).reduce((acc, val) => acc + val, 0);
            return sumA - sumB;
        });

        console.log(`Found ${minified.length} songs that reached the Top ${TOP_THRESHOLD}.`);

        await fs.writeFile(OUTPUT_FILE, JSON.stringify(minified, null, 2));
        console.log(`✓ Saved optimized dataset to ${OUTPUT_FILE}`);

    } catch (error) {
        console.error("Error processing data:", error);
    }
}

processData();