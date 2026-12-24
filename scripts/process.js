import fs from 'fs/promises';
import axios from 'axios';
import dotenv from 'dotenv';
import cliProgress from 'cli-progress';
import readline from 'node:readline/promises';

dotenv.config();

const GENIUS_TOKEN = process.env.GENIUS_API_TOKEN;
const SPOTIFY_ID = process.env.SPOTIFY_CLIENT_ID;
const SPOTIFY_SECRET = process.env.SPOTIFY_CLIENT_SECRET;

const MANUAL_MODE = process.argv.includes('--manual');
const DEBUG_MODE = process.argv.includes('--debug');
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

if (!GENIUS_TOKEN) {
    console.error('Error: GENIUS_API_TOKEN not found in .env file');
    process.exit(1);
}

let spotifyToken = null;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function normalize(str) {
    if (!str) return '';
    return str
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanSearchQuery(str) {
    if (!str) return '';
    return str
        .toLowerCase()
        .replace(/[\[\]\(\)]/g, '')
        .replace(/[^a-z0-9\s]/gi, '')
        .replace(/\s+/g, ' ')
        .replace(/^the\s+/i, '')
        .trim();
}

function cleanTop2000Title(str) {
    if (!str) return '';
    return str
        .toLowerCase()
        .replace(/\(albumversie\)/gi, '')
        .replace(/[\[\]\(\)]/g, '')
        .replace(/[^a-z0-9\s]/gi, '')
        .replace(/\s+/g, ' ')
        .replace(/^the\s+/i, '')
        .trim();
}

function cleanGeniusTitle(str) {
    if (!str) return '';
    return str
        .toLowerCase()
        .replace(/[\[\]\(\)]/g, '')
        .replace(/[^a-z0-9\s]/gi, '')
        .replace(/\s+/g, ' ')
        .replace(/^the\s+/i, '')
        .trim();
}

function extractAllArtists(artistStr) {
    const artists = artistStr
        .split(/\s(?:ft\.?|feat\.?|featuring|&|and|with|x|\+)\s/i)
        .map(a => a.trim())
        .filter(Boolean);
    return artists;
}

function getPrimaryArtistOnly(artistStr) {
    const primary = extractAllArtists(artistStr)[0] || artistStr;
    return primary.replace(/^the\s+/i, '').trim();
}

function createKeyFromUrl(detailUrl) {
    if (!detailUrl) return null;
    const parts = detailUrl.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

function nameKey(artist, title) {
    return `${normalize(artist)}_${normalize(title.replace(/\(albumversie\)/i, ''))}`;
}

function calculateSimilarity(str1, str2) {
    const s1 = normalize(str1);
    const s2 = normalize(str2);

    if (s1 === s2) return 1.0;

    // Levenshtein distance 
    const maxLen = Math.max(s1.length, s2.length);
    if (maxLen === 0) return 1.0;

    const distance = levenshteinDistance(s1, s2);
    const similarity = 1 - (distance / maxLen);

    if (similarity > 0.95) return similarity;

    if (s1.includes(s2) || s2.includes(s1)) {
        const ratio = Math.min(s1.length, s2.length) / Math.max(s1.length, s2.length);
        return 0.85 * ratio;
    }

    return similarity;
}

function levenshteinDistance(str1, str2) {
    const matrix = [];

    for (let i = 0; i <= str2.length; i++) {
        matrix[i] = [i];
    }

    for (let j = 0; j <= str1.length; j++) {
        matrix[0][j] = j;
    }

    for (let i = 1; i <= str2.length; i++) {
        for (let j = 1; j <= str1.length; j++) {
            if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
                matrix[i][j] = matrix[i - 1][j - 1];
            } else {
                matrix[i][j] = Math.min(
                    matrix[i - 1][j - 1] + 1,
                    matrix[i][j - 1] + 1,
                    matrix[i - 1][j] + 1
                );
            }
        }
    }

    return matrix[str2.length][str1.length];
}

function checkAllTop2000ArtistsInGenius(top2000Artist, geniusArtistNames) {
    const normalizedGenius = normalize(geniusArtistNames);

    const top2000Artists = extractAllArtists(top2000Artist);

    return top2000Artists.every(t2kArtist => {
        const normalizedT2K = normalize(t2kArtist);

        if (normalizedGenius.includes(normalizedT2K)) {
            return true;
        }

        const geniusWords = normalizedGenius.split(/\s+/);
        for (const word of geniusWords) {
            const similarity = calculateSimilarity(normalizedT2K, word);
            if (similarity >= 0.85) {
                return true;
            }
        }

        const t2kWords = normalizedT2K.split(/\s+/);
        const allWordsMatch = t2kWords.every(t2kWord => {
            return geniusWords.some(gWord => {
                const similarity = calculateSimilarity(t2kWord, gWord);
                return similarity >= 0.85;
            });
        });

        return allWordsMatch;
    });
}

async function askQuestion(multibar, question) {
    process.stdout.write('\x1B[?25h');
    const answer = await rl.question(question);
    process.stdout.write('\x1B[?25l');
    return answer.trim();
}

async function getSpotifyToken() {
    if (!SPOTIFY_ID || !SPOTIFY_SECRET) return null;
    if (spotifyToken) return spotifyToken;

    try {
        const response = await axios.post(
            'https://accounts.spotify.com/api/token',
            'grant_type=client_credentials',
            {
                headers: {
                    Authorization: `Basic ${Buffer.from(`${SPOTIFY_ID}:${SPOTIFY_SECRET}`).toString('base64')}`,
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );
        spotifyToken = response.data.access_token;
        return spotifyToken;
    } catch (error) {
        console.error('Error getting Spotify token:', error.message);
        return null;
    }
}

async function executeGeniusSearch(query) {
    try {
        const response = await axios.get('https://api.genius.com/search', {
            params: { q: query },
            headers: { Authorization: `Bearer ${GENIUS_TOKEN}` }
        });
        return response.data.response.hits;
    } catch (error) {
        if (error.response?.status === 429) {
            console.log('\nRate limited by Genius API, waiting 5 seconds...');
            await sleep(5000);
            return executeGeniusSearch(query);
        }
        console.error(`Genius search error: ${error.message}`);
        return null;
    }
}

function checkHitsForMatch(hits, artist, title, isTitleOnlySearch = false) {
    if (!hits?.length) return null;

    const primaryArtist = getPrimaryArtistOnly(artist);
    const hasMultipleArtists = artist.includes('&') ||
        artist.match(/\b(?:ft\.?|feat\.?|featuring|with|and)\b/i);

    const resultsToCheck = isTitleOnlySearch ? 15 : 10;

    for (const hit of hits.slice(0, resultsToCheck)) {
        const result = hit.result;

        const cleanedTop2000Title = cleanTop2000Title(title);
        const cleanedGeniusTitle = cleanGeniusTitle(result.title);
        const titleSimilarity = calculateSimilarity(cleanedTop2000Title, cleanedGeniusTitle);

        const titleMatch = titleSimilarity >= 0.85;

        if (DEBUG_MODE && titleSimilarity >= 0.7) {
            console.log(`\n[DEBUG] Comparing titles:`);
            console.log(`  Top2000: "${cleanedTop2000Title}"`);
            console.log(`  Genius:  "${cleanedGeniusTitle}"`);
            console.log(`  Similarity: ${titleSimilarity.toFixed(2)}`);
        }

        if (!titleMatch) continue;

        const cleanedPrimaryArtist = cleanSearchQuery(primaryArtist);
        const cleanedResultArtist = cleanSearchQuery(result.primary_artist.name);
        const primaryArtistSimilarity = calculateSimilarity(cleanedPrimaryArtist, cleanedResultArtist);

        if (DEBUG_MODE && titleMatch) {
            console.log(`[DEBUG] Comparing artists:`);
            console.log(`  Top2000 primary: "${cleanedPrimaryArtist}"`);
            console.log(`  Genius primary:  "${cleanedResultArtist}"`);
            console.log(`  Similarity: ${primaryArtistSimilarity.toFixed(2)}`);
        }

        const primaryThreshold = 0.85;
        const primaryArtistMatch = primaryArtistSimilarity >= primaryThreshold;

        if (titleMatch && primaryArtistMatch) {
            if (isTitleOnlySearch || DEBUG_MODE) {
                console.log(`[MATCH] Found: ${result.artist_names} - ${result.title}`);
            }
            return result.id;
        }

        if (hasMultipleArtists && titleMatch) {
            const allTop2000ArtistsInGenius = checkAllTop2000ArtistsInGenius(artist, result.artist_names);
            if (DEBUG_MODE) {
                console.log(`[DEBUG] Multi-artist check: ${allTop2000ArtistsInGenius}`);
            }
            if (allTop2000ArtistsInGenius) {
                if (isTitleOnlySearch || DEBUG_MODE) {
                    console.log(`[MULTI-ARTIST MATCH] Found: ${result.artist_names} - ${result.title}`);
                }
                return result.id;
            }
        }
    }

    return null;
}

async function searchGenius(artist, title, multibar = null) {
    const cleanTitle = cleanTop2000Title(title);
    const cleanArtist = cleanSearchQuery(artist);
    const primaryArtist = getPrimaryArtistOnly(artist);
    const cleanPrimaryArtist = cleanSearchQuery(primaryArtist);

    if (DEBUG_MODE) {
        console.log(`\n[DEBUG] Searching for: ${artist} - ${title}`);
        console.log(`[DEBUG] Cleaned: ${cleanArtist} ${cleanTitle}`);
    }

    let hits = await executeGeniusSearch(`${cleanArtist} ${cleanTitle}`);
    let matchFound = checkHitsForMatch(hits, artist, title);
    if (matchFound) return matchFound;

    if (primaryArtist !== artist) {
        hits = await executeGeniusSearch(`${cleanPrimaryArtist} ${cleanTitle}`);
        matchFound = checkHitsForMatch(hits, artist, title);
        if (matchFound) return matchFound;
    }

    hits = await executeGeniusSearch(cleanTitle);
    matchFound = checkHitsForMatch(hits, artist, title, true);
    if (matchFound) return matchFound;

    if (MANUAL_MODE) {
        console.log('\n'.repeat(2));
        console.log(`-- MANUAL INPUT REQUIRED --`);
        console.log(`Original: ${artist} - ${title}`);
        console.log(`Search performed: "${cleanArtist} ${cleanTitle}"`);

        if (hits?.length) {
            console.log('\nTop results found (from title-only search):');
            hits.slice(0, 5).forEach((hit, idx) => {
                console.log(`  ${idx + 1}. [ID: ${hit.result.id}] ${hit.result.artist_names} - ${hit.result.title}`);
            });
        } else {
            console.log('No results found.');
        }

        const input = await askQuestion(
            multibar,
            'Enter Genius song ID, "none" if not on Genius, or press Enter to skip: '
        );

        if (input.toLowerCase() === 'none') {
            return 'NONE'; // Special marker
        }

        if (input && !isNaN(Number(input))) {
            return Number(input);
        }
    } else if (DEBUG_MODE) {
        console.log('\n');
        console.log(`-- NOT FOUND --`);
        console.log(`Original: ${artist} - ${title}`);
        console.log(`Search performed: "${cleanArtist} ${cleanTitle}"`);
        if (hits?.length) {
            console.log('Top results:');
            hits.slice(0, 3).forEach((hit, idx) => {
                console.log(`  ${idx + 1}. ${hit.result.artist_names} - ${hit.result.title}`);
            });
        }
        console.log("\n");
    }

    return null;
}

async function getGeniusData(songId) {
    try {
        const response = await axios.get(
            `https://api.genius.com/songs/${songId}`,
            { headers: { Authorization: `Bearer ${GENIUS_TOKEN}` } }
        );

        const song = response.data.response.song;
        const spotifyMedia = song.media?.find(m => m.provider === 'spotify');
        const youtubeMedia = song.media?.find(m => m.provider === 'youtube');

        return {
            coverUrl: song.song_art_image_url || null,
            releaseDate: song.release_date || null,
            language: song.language || null,
            geniusId: song.id,
            spotifyId: spotifyMedia?.native_uri?.split(':').pop() || null,
            youtubeUrl: youtubeMedia?.url || null,
            theme: {
                primary_color: song.song_art_primary_color || null,
                secondary_color: song.song_art_secondary_color || null,
                text_color: song.song_art_text_color || null
            }
        };
    } catch (error) {
        if (error.response?.status === 429) {
            console.log('\nRate limited by Genius API, waiting 5 seconds...');
            await sleep(5000);
            return getGeniusData(songId);
        }
        console.error(`Error fetching Genius data for song ${songId}: ${error.message}`);
        return null;
    }
}

async function getSpotifyPreview(artist, title) {
    const token = await getSpotifyToken();
    if (!token) return null;

    try {
        const primaryArtist = getPrimaryArtistOnly(artist);
        const response = await axios.get(
            'https://api.spotify.com/v1/search',
            {
                params: {
                    q: `track:${title} artist:${primaryArtist}`,
                    type: 'track',
                    limit: 10
                },
                headers: { Authorization: `Bearer ${token}` }
            }
        );

        for (const track of response.data.tracks?.items ?? []) {
            const titleSimilarity = calculateSimilarity(title, track.name);
            const artistSimilarity = calculateSimilarity(primaryArtist, track.artists[0].name);

            if (titleSimilarity >= 0.85 && artistSimilarity >= 0.85) {
                return { id: track.id, previewUrl: track.preview_url };
            }
        }

        return null;
    } catch (error) {
        if (error.response?.status === 429) {
            console.log('\nRate limited by Spotify API, waiting 2 seconds...');
            await sleep(2000);
            return getSpotifyPreview(artist, title);
        }
        console.error(`Spotify search error: ${error.message}`);
        return null;
    }
}

async function getDeezerPreview(artist, title) {
    try {
        const primaryArtist = getPrimaryArtistOnly(artist);
        const response = await axios.get('https://api.deezer.com/search', {
            params: { q: `artist:"${primaryArtist}" track:"${title}"`, limit: 10 }
        });

        for (const track of response.data.data ?? []) {
            const titleSimilarity = calculateSimilarity(title, track.title);
            const artistSimilarity = calculateSimilarity(primaryArtist, track.artist.name);

            if (titleSimilarity >= 0.85 && artistSimilarity >= 0.85) {
                return { id: String(track.id), previewUrl: "https://top2000.leis.ink/api/deezer-preview/" + String(track.id) };
            }
        }

        return null;
    } catch (error) {
        console.error(`Deezer search error: ${error.message}`);
        return null;
    }
}

async function processData() {
    console.log('Loading existing data...');
    if (MANUAL_MODE) console.log('*** MANUAL MODE ENABLED ***\n');
    if (DEBUG_MODE) console.log('*** DEBUG MODE ENABLED ***\n');

    let songs = [];
    try {
        songs = JSON.parse(await fs.readFile('data/songs.json', 'utf-8'));
        console.log(`Loaded ${songs.length} existing songs\n`);
    } catch (error) {
        // Never overwrite an unreadable songs.json
        if (error.code !== 'ENOENT') throw error;
        console.log('No existing data found, starting fresh\n');
    }

    const byHistoryUrl = new Map();
    const byDetailUrl = new Map();
    const byName = new Map();

    function addToIndex(song) {
        const { historyUrl, detailUrl } = song.external?.top2000 ?? {};
        if (historyUrl) byHistoryUrl.set(historyUrl, song);
        if (detailUrl) byDetailUrl.set(createKeyFromUrl(detailUrl), song);
        byName.set(nameKey(song.artist, song.title), song);
    }

    function findSong(track) {
        return byHistoryUrl.get(track.historyUrl)
            ?? byDetailUrl.get(createKeyFromUrl(track.detailUrl))
            ?? byName.get(nameKey(track.artist, track.title));
    }

    songs.forEach(addToIndex);

    const files = await fs.readdir('data/raw');
    const allFiles = files.filter(f => f.endsWith('.json')).sort().reverse();
    // "node process.js 2026" or, without a year, only the newest file
    const years = process.argv.slice(2).filter(a => /^\d{4}$/.test(a));
    const jsonFiles = years.length ? years.map(y => `${y}.json`) : allFiles.slice(0, 1);

    console.log(`Processing ${jsonFiles.join(', ')}...\n`);

    const multibar = new cliProgress.MultiBar({
        clearOnComplete: false,
        hideCursor: true,
        format: ' {bar} | {percentage}% | {value}/{total} | {message}'
    }, cliProgress.Presets.shades_grey);

    let totalProcessed = 0;
    let newSongs = 0;
    let totalMatched = 0;
    let totalMultiArtist = 0;

    for (const file of jsonFiles) {
        const year = file.replace('.json', '');
        const rawData = JSON.parse(await fs.readFile(`data/raw/${file}`, 'utf-8'));
        const fileBar = multibar.create(rawData.positions.length, 0, { message: `Year ${year}` });

        for (let i = 0; i < rawData.positions.length; i++) {
            const item = rawData.positions[i];
            const track = item.track;

            fileBar.update(i + 1, {
                message: `${track.artist.substring(0, 20)} - ${track.title.substring(0, 20)}`
            });

            let song = findSong(track);

            if (!song) {
                song = {
                    artist: track.artist,
                    title: track.title,
                    coverUrl: track.coverUrl,
                    previewUrl: track.previewUrl,
                    releaseDate: null,
                    language: null,
                    positions: {},
                    external: {
                        top2000: {
                            historyUrl: track.historyUrl,
                            detailUrl: track.detailUrl
                        }
                    },
                    theme: null
                };
                songs.push(song);
                addToIndex(song);
                newSongs++;
            }

            // Fill in what older records miss, without overwriting anything
            song.external.top2000 ??= {};
            song.external.top2000.historyUrl ||= track.historyUrl;
            song.external.top2000.detailUrl ||= track.detailUrl;

            song.positions[year] = item.position.current;

            const needsData = !song.external.genius;

            if (needsData) {
                const hasMultipleArtists = track.artist.includes('&') ||
                    track.artist.match(/\b(?:ft\.?|feat\.?|featuring|with|and)\b/i);

                if (hasMultipleArtists) totalMultiArtist++;

                const geniusId = await searchGenius(track.artist, track.title, multibar);

                if (geniusId === 'NONE') {
                    song.external.genius = { id: null };
                } else if (geniusId) {
                    totalMatched++;
                    const geniusData = await getGeniusData(geniusId);

                    if (geniusData) {
                        song.coverUrl = geniusData.coverUrl || song.coverUrl;
                        song.releaseDate = geniusData.releaseDate;
                        song.language = geniusData.language;
                        song.theme = geniusData.theme;
                        song.external.genius = { id: geniusData.geniusId };

                        if (geniusData.spotifyId) {
                            song.external.spotify = { id: geniusData.spotifyId };
                        }
                        if (geniusData.youtubeUrl) {
                            song.external.youtube = { videoUrl: geniusData.youtubeUrl };
                        }
                    }
                }
            }

            if (needsData && !song.previewUrl) {
                const deezer = await getDeezerPreview(track.artist, track.title);
                if (deezer?.previewUrl) {
                    song.previewUrl = deezer.previewUrl;
                    song.external.deezer = { id: deezer.id };
                } else if (SPOTIFY_ID && SPOTIFY_SECRET) {
                    const spotify = await getSpotifyPreview(track.artist, track.title);
                    if (spotify?.previewUrl) {
                        song.previewUrl = spotify.previewUrl;
                        if (!song.external.spotify) {
                            song.external.spotify = { id: spotify.id };
                        }
                    }
                }
            }

            totalProcessed++;

            if ((i + 1) % 50 === 0) {
                await fs.writeFile('data/songs.json', JSON.stringify(songs, null, 2));
            }
        }

        fileBar.stop();
        await fs.writeFile('data/songs.json', JSON.stringify(songs, null, 2));
    }

    multibar.stop();

    await fs.writeFile('data/songs.json', JSON.stringify(songs, null, 2));

    console.log(`\n✓ Done!`);
    console.log(`Total songs processed: ${totalProcessed}`);
    console.log(`New songs added: ${newSongs}`);
    console.log(`Songs in database: ${songs.length}`);

    if (MANUAL_MODE) {
        rl.close();
    }

    process.exit(0);
}

processData().catch(error => {
    console.error('\nFatal error:', error);
    process.exit(1);
});
