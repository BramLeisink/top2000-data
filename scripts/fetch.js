import fs from 'fs/promises';

async function run() {
    const filePath = './data/songs.json'; // Ensure this path is correct for your repo

    try {
        // 1. You MUST await the readFile call
        const fileContent = await fs.readFile(filePath, 'utf-8');

        // 2. Now that it's a string, we can parse it
        const songs = JSON.parse(fileContent);

        let count = 0;
        const updatedSongs = songs.map(song => {
            const deezerId = song.external?.deezer?.id;
            if (deezerId) {
                count++;
                return {
                    ...song,
                    previewUrl: `https://top2000.leis.ink/api/deezer-preview/${deezerId}`
                };
            }
            return song;
        });

        await fs.writeFile(filePath, JSON.stringify(updatedSongs, null, 2));
        console.log(`Successfully updated ${count} songs.`);

    } catch (error) {
        console.error("Error processing JSON:", error.message);
    }
}

run();