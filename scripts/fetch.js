import fs from 'fs/promises';
import axios from 'axios';

// Fetch raw data from NPO Radio 2
async function fetchData() {
    const sources = JSON.parse(await fs.readFile('data/sources.json', 'utf-8'));

    await fs.mkdir('data/raw', { recursive: true });

    for (const source of sources) {
        const filename = `data/raw/${source.year}.json`;

        // Skip if already exists
        try {
            await fs.access(filename);
            console.log(`✓ ${source.year} already exists`);
            continue;
        } catch { }

        // Fetch
        console.log(`Fetching ${source.year}...`);
        const response = await axios.get(source.url);
        await fs.writeFile(filename, JSON.stringify(response.data, null, 2));
        console.log(`✓ Saved ${source.year}`);
    }

    console.log('\nDone!');
}

fetchData().catch(console.error);