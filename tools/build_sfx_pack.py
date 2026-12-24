"""
ShipBattle — Commercial-Safe CC0 Recorded Naval SFX Downloader & FFmpeg Mastering Pipeline
Source Repository: https://github.com/lavenderdotpet/CC0-Public-Domain-Sounds (License: CC0 1.0 Universal)
+ Wikimedia Commons verified CC0 / Public-Domain Ocean Surf & Wind Field Recordings.

Masters all SFX into universal 44.1kHz Web-Audio-ready MP3 assets in `public/assets/sfx/`:
- Removes leading dead silence on one-shots for 0ms frame-accurate animation sync.
- Applies equal-power wrap-around crossfades on continuous loops so transitions are 100% seamless.
"""

import json
import subprocess
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(r"C:\Users\tu.phung\Desktop\Bot hỗ trợ check lỗi hddt\ShipBattle")
RAW_SFX = ROOT / "raw_sfx"
OUT_SFX = ROOT / "public" / "assets" / "sfx"
RAW_SFX.mkdir(parents=True, exist_ok=True)
OUT_SFX.mkdir(parents=True, exist_ok=True)

GH_BASE = "https://raw.githubusercontent.com/lavenderdotpet/CC0-Public-Domain-Sounds/HEAD/"

# Curated 100% CC0-1.0 real recorded foley & naval assets
CC0_ONE_SHOTS: dict[str, tuple[str, str]] = {
    # Real recorded cannon blasts & black-powder explosions
    "cannon_01": ("25-CC0-bang-sfx/cannon_01.ogg", "-af aresample=44100,volume=1.15"),
    "cannon_02": ("25-CC0-bang-sfx/cannon_02.ogg", "-af aresample=44100,volume=1.15"),
    "cannon_03": ("25-CC0-bang-sfx/cannon_03.ogg", "-af aresample=44100,volume=1.15"),
    "cannon_04": ("25-CC0-bang-sfx/cannon_04.ogg", "-af aresample=44100,volume=1.15"),
    "hull_explosion": ("100-CC0-SFX/explosion.ogg", "-af aresample=44100,volume=1.05"),

    # Real recorded timber creaks & hull strain
    "wood_creak_01": ("kenney_rpgaudio/Audio/creak1.ogg", "-af aresample=44100,lowpass=f=3200"),
    "wood_creak_02": ("kenney_rpgaudio/Audio/creak2.ogg", "-af aresample=44100,lowpass=f=3200"),
    "wood_creak_03": ("kenney_rpgaudio/Audio/creak3.ogg", "-af aresample=44100,lowpass=f=3200"),
    "wood_creak_04": ("100-CC0-wood-metal-SFX/wood_squeak_01.ogg", "-af asetrate=44100*0.78,aresample=44100,lowpass=f=2400"),

    # Real recorded wood shattering, mast snapping & heavy collision slams
    "wood_break_01": ("100-CC0-wood-metal-SFX/wood_breaking_01.ogg", "-af aresample=44100"),
    "wood_break_02": ("100-CC0-wood-metal-SFX/wood_breaking_02.ogg", "-af aresample=44100"),
    "wood_crack_01": ("100-CC0-wood-metal-SFX/wood_cracking_01.ogg", "-af aresample=44100"),
    "wood_crack_02": ("100-CC0-wood-metal-SFX/wood_cracking_03.ogg", "-af aresample=44100"),
    "collision_slam_01": ("100-CC0-wood-metal-SFX/wood_slam_01.ogg", "-af asetrate=44100*0.86,aresample=44100,volume=1.2"),
    "collision_slam_02": ("100-CC0-wood-metal-SFX/wood_slam_03.ogg", "-af asetrate=44100*0.84,aresample=44100,volume=1.2"),

    # Keel grounding / scraping against sandbar & reef stones
    "grounding_scrape": ("100-cc0-sfx-2/sfx100v2_stones_01.ogg", "-af asetrate=44100*0.76,aresample=44100,lowpass=f=2200"),

    # Canvas sails & rope rigging flapping in wind
    "sail_flap_01": ("kenney_rpgaudio/Audio/cloth1.ogg", "-af asetrate=44100*0.85,aresample=44100"),
    "sail_flap_02": ("kenney_rpgaudio/Audio/cloth3.ogg", "-af asetrate=44100*0.85,aresample=44100"),
    "sail_flap_03": ("Micro Pack - Organic Wooshes/Gentle Swish.wav", "-af asetrate=44100*0.82,aresample=44100,lowpass=f=2600"),

    # Real recorded water splashes (cannonball plunge, bow wave slam, capsizing splash)
    "splash_heavy_01": ("100-CC0-SFX/splash_01.ogg", "-af asetrate=44100*0.88,aresample=44100"),
    "splash_heavy_02": ("100-CC0-SFX/splash_02.ogg", "-af asetrate=44100*0.85,aresample=44100"),
    "splash_spray_01": ("40-cc0-water-splash-slime-sfx/splash_01.ogg", "-af aresample=44100"),
    "splash_spray_02": ("40-cc0-water-splash-slime-sfx/splash_04.ogg", "-af aresample=44100"),
    "splash_spray_03": ("40-cc0-water-splash-slime-sfx/splash_08.ogg", "-af aresample=44100"),

    # Real recorded thunder crack & rumble
    "thunder_01": ("100-cc0-sfx-2/sfx100v2_thunder_01.ogg", "-af aresample=44100,volume=1.25"),
}

CC0_LOOPS: dict[str, tuple[str, str]] = {
    "loop_water_calm": ("40-cc0-water-splash-slime-sfx/loop_water_01.ogg", "aresample=44100,lowpass=f=2400"),
    "loop_water_rough": ("30-cc0-sfx-loops/water_flowing.ogg", "asetrate=44100*0.72,aresample=44100,lowpass=f=1850"),
    "loop_rain": ("40-cc0-water-splash-slime-sfx/loop_rain.ogg", "aresample=44100"),
    "loop_flood_bubbles": ("40-cc0-water-splash-slime-sfx/loop_bubbles_02.ogg", "asetrate=44100*0.82,aresample=44100,lowpass=f=2100"),
}


def download_file(url: str, dest: Path) -> Path:
    if dest.exists() and dest.stat().st_size > 256:
        return dest
    req = urllib.request.Request(url, headers={"User-Agent": "ShipBattle-CC0-AudioBuilder/1.0"})
    with urllib.request.urlopen(req, timeout=25) as r:
        dest.write_bytes(r.read())
    return dest


def query_wikimedia_cc0_audio(search_term: str) -> tuple[str, str] | None:
    """Finds a strictly CC0 / Public Domain .ogg/.wav/.flac field recording on Wikimedia Commons."""
    api = (
        "https://commons.wikimedia.org/w/api.php?action=query&generator=search"
        f"&gsrsearch={urllib.parse.quote(search_term + ' ogg')}&gsrnamespace=6&gsrlimit=12"
        "&prop=imageinfo&iiprop=url|size|extmetadata&format=json"
    )
    req = urllib.request.Request(api, headers={"User-Agent": "ShipBattle-CC0-AudioBuilder/1.0"})
    data = json.loads(urllib.request.urlopen(req, timeout=15).read().decode())
    pages = (data.get("query") or {}).get("pages") or {}
    for _, p in pages.items():
        title = p.get("title", "")
        if not title.lower().endswith((".ogg", ".oga", ".wav", ".flac")):
            continue
        ii = (p.get("imageinfo") or [{}])[0]
        size = ii.get("size", 0)
        if size < 15000 or size > 9_000_000:
            continue
        meta = ii.get("extmetadata") or {}
        lic = (meta.get("LicenseShortName") or {}).get("value", "")
        if any(k in lic.lower() for k in ("cc0", "public domain", "pd-")):
            return ii["url"], f"Wikimedia Commons ({lic}) — {title}"
    return None


def get_duration(path: Path) -> float:
    cmd = [
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(path)
    ]
    out = subprocess.check_output(cmd, text=True).strip()
    return float(out)


def make_seamless_loop(src: Path, dst: Path, filter_chain: str, target_max_sec: float = 10.0) -> float:
    """Trims to target_max_sec and wraps the last 1.0s over the first 1.0s using equal-power acrossfade."""
    tmp = RAW_SFX / f"_tmp_{dst.stem}.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(src),
         "-t", str(target_max_sec + 1.2), "-af", filter_chain, "-ac", "2", "-ar", "44100", str(tmp)],
        check=True
    )
    dur = get_duration(tmp)
    if dur > 3.2:
        xf = min(1.1, dur * 0.22)
        mid = dur - xf
        # Split into [0..mid] (A) and [mid..dur] (B), then acrossfade B -> A so end matches start seamlessly!
        af_complex = (
            f"[0:a]atrim=0:{mid:.3f},asetpts=PTS-STARTPTS[a];"
            f"[0:a]atrim={mid:.3f}:{dur:.3f},asetpts=PTS-STARTPTS[b];"
            f"[b][a]acrossfade=d={xf:.3f}:c1=qsin:c2=qsin"
        )
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(tmp),
             "-filter_complex", af_complex, "-c:a", "libmp3lame", "-b:a", "144k", str(dst)],
            check=True
        )
    else:
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(tmp),
             "-c:a", "libmp3lame", "-b:a", "144k", str(dst)],
            check=True
        )
    if tmp.exists():
        tmp.unlink()
    return round(get_duration(dst), 3)


def build_all() -> None:
    manifest: dict[str, dict] = {}

    # 1. Master all one-shot SFX
    for key, (rel_path, extra_args) in CC0_ONE_SHOTS.items():
        url = GH_BASE + urllib.parse.quote(rel_path, safe="/")
        raw_file = RAW_SFX / Path(rel_path).name
        download_file(url, raw_file)

        out_file = OUT_SFX / f"{key}.mp3"
        # Strip dead leading silence (< -46dB) so impact transient aligns immediately with visual event!
        parts = extra_args.split(" ", 1)
        af = parts[1] if len(parts) > 1 else "aresample=44100"
        af_full = f"silenceremove=start_periods=1:start_silence=0.005:start_threshold=-46dB,{af}"

        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(raw_file),
             "-af", af_full, "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", str(out_file)],
            check=True
        )
        dur = round(get_duration(out_file), 3)
        manifest[key] = {
            "file": f"assets/sfx/{out_file.name}",
            "duration": dur,
            "license": "CC0-1.0 Universal",
            "source": f"lavenderdotpet/CC0-Public-Domain-Sounds/{rel_path}",
        }
        print(f"[SFX] {key:20s} -> {dur:5.2f}s ({out_file.stat().st_size // 1024} KB)")

    # 2. Master continuous loops from CC0 repo
    for key, (rel_path, af) in CC0_LOOPS.items():
        url = GH_BASE + urllib.parse.quote(rel_path, safe="/")
        raw_file = RAW_SFX / Path(rel_path).name
        download_file(url, raw_file)
        out_file = OUT_SFX / f"{key}.mp3"
        dur = make_seamless_loop(raw_file, out_file, af, target_max_sec=9.5)
        manifest[key] = {
            "file": f"assets/sfx/{out_file.name}",
            "duration": dur,
            "license": "CC0-1.0 Universal",
            "source": f"lavenderdotpet/CC0-Public-Domain-Sounds/{rel_path}",
        }
        print(f"[LOOP] {key:19s} -> {dur:5.2f}s ({out_file.stat().st_size // 1024} KB)")

    # 3. Try fetching real field-recorded Ocean Surf & Howling Wind from Wikimedia Commons (strictly CC0/PD!)
    ocean_hit = query_wikimedia_cc0_audio("ocean waves shore") or query_wikimedia_cc0_audio("sea waves")
    if ocean_hit:
        w_url, w_credit = ocean_hit
        raw_ocean = download_file(w_url, RAW_SFX / "wiki_ocean_waves.ogg")
        out_ocean = OUT_SFX / "loop_ocean_surf.mp3"
        dur = make_seamless_loop(raw_ocean, out_ocean, "aresample=44100,highpass=f=45,lowpass=f=4800", target_max_sec=12.0)
        manifest["loop_ocean_surf"] = {
            "file": f"assets/sfx/{out_ocean.name}",
            "duration": dur,
            "license": "CC0 / Public Domain",
            "source": w_credit,
        }
        print(f"[WIKI-CC0] loop_ocean_surf -> {dur:5.2f}s | {w_credit}")

    wind_hit = query_wikimedia_cc0_audio("wind howling") or query_wikimedia_cc0_audio("strong wind")
    if wind_hit:
        w_url, w_credit = wind_hit
        raw_wind = download_file(w_url, RAW_SFX / "wiki_wind.ogg")
        out_wind = OUT_SFX / "loop_wind_gale.mp3"
        dur = make_seamless_loop(raw_wind, out_wind, "aresample=44100,highpass=f=80,lowpass=f=3600", target_max_sec=11.0)
        manifest["loop_wind_gale"] = {
            "file": f"assets/sfx/{out_wind.name}",
            "duration": dur,
            "license": "CC0 / Public Domain",
            "source": w_credit,
        }
        print(f"[WIKI-CC0] loop_wind_gale  -> {dur:5.2f}s | {w_credit}")

    (OUT_SFX / "sfx_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    total_kb = sum(p.stat().st_size for p in OUT_SFX.glob("*.mp3")) // 1024
    print(f"\n[DONE] Built {len(manifest)} commercial-grade CC0 audio files ({total_kb} KB total).")


if __name__ == "__main__":
    build_all()
