import json
import time
from pathlib import Path
from lyricsgenius import Genius
from tqdm import tqdm
from concurrent.futures import ThreadPoolExecutor, as_completed
import threading

# Configuration
GENIUS_TOKEN = "rSZOL-hjIntackE3jHFgtpKswSZgQ_TGLHclSUAF1mavGvpGr-zRyF7BkNZqVJNU"
SAVE_INTERVAL = 50  # Save every 50 songs
SONGS_FILE = Path("data/songs.json")
MAX_WORKERS = 10  # Number of concurrent threads

genius = Genius(GENIUS_TOKEN)

# Thread-safe counter and lock for saving
save_lock = threading.Lock()
processed_count = 0


def clean_lyrics(lyrics):
    """Remove square brackets and replace them with empty lines (except at beginning/end)."""
    if not lyrics:
        return lyrics

    lines = lyrics.split("\n")
    cleaned_lines = []

    for i, line in enumerate(lines):
        # Check if line contains square brackets
        if "[" in line and "]" in line:
            # Skip this line but add empty line if not at beginning or end
            if i > 0 and i < len(lines) - 1:
                # Only add empty line if the previous line wasn't already empty
                if cleaned_lines and cleaned_lines[-1] != "":
                    cleaned_lines.append("")
        else:
            cleaned_lines.append(line)

    # Remove leading empty lines
    while cleaned_lines and cleaned_lines[0] == "":
        cleaned_lines.pop(0)

    # Remove trailing empty lines
    while cleaned_lines and cleaned_lines[-1] == "":
        cleaned_lines.pop()

    return "\n".join(cleaned_lines)


def get_lyrics(genius_id):
    """Fetch lyrics for a given Genius ID."""
    try:
        lyrics = genius.lyrics(genius_id)
        return clean_lyrics(lyrics)
    except Exception as e:
        return None


def process_song(song_data):
    """Process a single song and return the result."""
    index, song = song_data
    genius_id = song.get("external", {}).get("genius", {}).get("id")

    try:
        lyrics = get_lyrics(genius_id)

        return {
            "index": index,
            "success": lyrics is not None,
            "lyrics": lyrics,
            "artist": song.get("artist", "Unknown")[:25],
            "title": song.get("title", "Unknown")[:25],
        }
    except Exception as e:
        return {
            "index": index,
            "success": False,
            "lyrics": None,
            "artist": song.get("artist", "Unknown")[:25],
            "title": song.get("title", "Unknown")[:25],
            "error": str(e),
        }


def add_lyrics_to_songs():
    """Main function to add lyrics to songs that don't have them."""
    global processed_count

    print("Loading songs.json...")

    with open(SONGS_FILE, "r", encoding="utf-8") as f:
        songs = json.load(f)

    print(f"Loaded {len(songs)} songs\n")

    # Find songs that need lyrics
    songs_to_process = []
    for i, song in enumerate(songs):
        genius_id = song.get("external", {}).get("genius", {}).get("id")
        if genius_id and song.get("lyrics") is None:
            songs_to_process.append((i, song))

    songs_with_genius = [
        s for s in songs if s.get("external", {}).get("genius", {}).get("id")
    ]
    songs_with_lyrics = [s for s in songs if s.get("lyrics") is not None]

    print(f"Songs with Genius ID: {len(songs_with_genius)}")
    print(f"Songs already with lyrics: {len(songs_with_lyrics)}")
    print(f"Songs needing lyrics: {len(songs_to_process)}")
    print(f"Using {MAX_WORKERS} concurrent threads\n")

    if not songs_to_process:
        print("All songs already have lyrics!")
        return

    # Process songs with multithreading
    successful = 0
    failed = 0
    last_save_count = 0

    with tqdm(
        total=len(songs_to_process),
        desc="Adding lyrics",
        unit="song",
        bar_format="{l_bar}{bar}| {n_fmt}/{total_fmt} [{elapsed}<{remaining}, {rate_fmt}]",
    ) as pbar:

        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
            # Submit all tasks
            futures = {
                executor.submit(process_song, song_data): song_data
                for song_data in songs_to_process
            }

            # Process completed tasks
            for future in as_completed(futures):
                result = future.result()

                # Update the song with lyrics
                if result["success"]:
                    songs[result["index"]]["lyrics"] = result["lyrics"]
                    successful += 1
                else:
                    failed += 1
                    if "error" in result:
                        tqdm.write(
                            f"\nError: {result['artist']} - {result['title']}: {result['error']}"
                        )

                processed_count += 1

                # Update progress bar
                pbar.set_postfix_str(f"{result['artist']} - {result['title']}")
                pbar.update(1)

                # Save periodically (thread-safe)
                if processed_count - last_save_count >= SAVE_INTERVAL:
                    with save_lock:
                        if processed_count - last_save_count >= SAVE_INTERVAL:
                            tqdm.write(
                                f"\nSaving progress... ({processed_count}/{len(songs_to_process)})"
                            )
                            with open(SONGS_FILE, "w", encoding="utf-8") as f:
                                json.dump(songs, f, indent=2, ensure_ascii=False)
                            last_save_count = processed_count

    # Final save
    print("\nSaving final data...")
    with open(SONGS_FILE, "w", encoding="utf-8") as f:
        json.dump(songs, f, indent=2, ensure_ascii=False)

    print("\n✓ Done!")
    print(f"Total songs processed: {processed_count}")
    print(f"Successfully added lyrics: {successful}")
    print(f"Failed: {failed}")
    print(f"Total songs in database: {len(songs)}")


if __name__ == "__main__":
    add_lyrics_to_songs()
