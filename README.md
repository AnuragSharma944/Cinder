<div align="center">

<br/>

<img src=".github/assets/cinder-icon.png" alt="Cinder" width="96" height="96" />

# Cinder

### Every game you own. Behind liquid glass.

A native Windows game launcher built with Tauri 2 and Rust.<br/>
One quiet home for your library, cloud saves, playtime, and friends.<br/>
<sub><em>Vibe coded app btw because why not lol XD!</em></sub>

<br/>

<a href="https://github.com/AnuragSharma944/Cinder/releases/latest">
  <img src=".github/assets/download-windows.svg" alt="Download for Windows" height="44" />
</a>

<br/><br/>

<sub>
  <a href="https://github.com/AnuragSharma944/Cinder/releases/latest">Latest Release</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#design">Design</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#library">Library</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#cloud-saves">Cloud Saves</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#specifications">Specifications</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://cinder-api-lilac.vercel.app/privacy">Privacy</a>
</sub>

<br/><br/>

<img src=".github/assets/shot-home.jpg" alt="Cinder Home" width="100%" />

<br/>

<sub>
  Windows 10 / 11 (x64) &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://github.com/AnuragSharma944/Cinder/releases/latest">
    <img src="https://img.shields.io/github/v/release/AnuragSharma944/Cinder?label=&color=1f9d63&labelColor=0d1c15&style=flat-square" alt="Release" align="center" />
  </a> &nbsp;&nbsp;·&nbsp;&nbsp;
  Signed auto-updates &nbsp;&nbsp;·&nbsp;&nbsp;
  Zero telemetry
</sub>

</div>

<br/>
<p align="center"><img src=".github/assets/divider.svg" alt="" width="100%" /></p>
<br/>

<div align="center">

## Designed to disappear.

Translucent **Integrated Glass** surfaces, a sliding navigation lens, and crystal-clear **LiquidSwitch** controls.<br/>
Motion only answers your hand — nothing bounces without a reason.

</div>

<br/>

<a id="design"></a>
<a id="library"></a>

### Library

Every game you already own, brought together without manual setup. Cinder reads existing launcher manifests and standalone game folders, merges duplicates cleanly, and keeps your favorites, playtime, and covers in sync.

<br/>

<img src=".github/assets/shot-library.jpg" alt="Cinder Library" width="100%" />

<br/><br/>

### Catalogue

Browse new releases, popular picks, and top-rated classics across every storefront. Rich game pages, scrollable media galleries, and one-click *Add to Library* — powered by IGDB, RAWG, and SteamGridDB through Cinder Cloud.

<br/>

<img src=".github/assets/shot-catalogue.jpg" alt="Cinder Catalogue" width="100%" />

<br/><br/>

### Search

The navigation capsule expands straight into a focused full-page Search view, surfacing **Trending Now** and **Recommended** rails before you even finish typing.

<br/>

<img src=".github/assets/shot-search.jpg" alt="Cinder Search" width="100%" />

<br/>
<p align="center"><img src=".github/assets/divider.svg" alt="" width="100%" /></p>
<br/>

<a id="cloud-saves"></a>

<div align="center">

## Private by architecture.

Your library lives on your PC. Your cloud saves live in your own Google Drive.

</div>

<br/>

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Cloud Saves via Ludusavi</strong><br/><br/>
      Cinder bundles <a href="https://github.com/mtkennerly/ludusavi"><strong>Ludusavi</strong></a> (<code>v0.31.0</code>, SHA-256 verified) directly inside the installer. Saves are zipped into your own Drive under <code>Cinder Saves/&lt;Game&gt;/</code> with a 3-backup history — using only the narrow <code>drive.file</code> scope.
    </td>
    <td width="50%" valign="top">
      <strong>Isolated Downloads Engine</strong><br/><br/>
      Bundles <a href="https://github.com/aria2/aria2"><strong>aria2c</strong></a> (<code>v1.37.0</code>, SHA-256 verified) bound strictly to <code>127.0.0.1</code> with a random 32-byte session secret. Supports magnet links, <code>.torrent</code> files, direct HTTPS URLs, and optional user-supplied HTTPS JSON feeds. Ships zero preloaded sources.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Automatic Playtime</strong><br/><br/>
      Syncs lifetime Steam playtime straight from local disk (<code>localconfig.vdf</code>) with no API key required, and records session time automatically for games you add manually.
    </td>
    <td width="50%" valign="top">
      <strong>Friends &amp; Account Isolation</strong><br/><br/>
      Claim a unique one-time <code>@username</code> after Google Sign-In, view friends inside a compact morphing glass popover, and switch accounts cleanly with SHA-256 isolated local profile snapshots.
    </td>
  </tr>
</table>

<br/>
<p align="center"><img src=".github/assets/divider.svg" alt="" width="100%" /></p>
<br/>

## Getting Started

1. Download **`Cinder_*_x64-setup.exe`** from [Releases](https://github.com/AnuragSharma944/Cinder/releases/latest).
2. Install and open **Cinder** — installed games are detected automatically.
3. *(Optional)* Sign in under **Settings → Account** to enable **Google Drive Cloud Saves**, claim your `@username`, and connect with friends.

> <sub>While Google finishes brand verification for Cinder, you may see a *"Google hasn't verified this app"* notice on first sign-in. Choose **Advanced → Go to Cinder** to continue — OAuth refresh tokens are stored safely in Windows Credential Manager.</sub>

<br/>
<p align="center"><img src=".github/assets/divider.svg" alt="" width="100%" /></p>
<br/>

<a id="specifications"></a>

## Specifications

| | |
| :--- | :--- |
| **Desktop Runtime** | [Tauri 2](https://v2.tauri.app/) · Rust · WebView2 |
| **Interface** | React 18 · TypeScript · Vite · Integrated Glass CSS |
| **Local Database** | SQLite · Per-account SHA-256 snapshot isolation |
| **Save Engine** | [Ludusavi](https://github.com/mtkennerly/ludusavi) `v0.31.0` (bundled · MIT) |
| **Download Engine** | [aria2c](https://github.com/aria2/aria2) `v1.37.0` (bundled · GPL-2.0) |
| **Metadata &amp; Art** | IGDB · RAWG · SteamGridDB (via Cinder Cloud proxy) |
| **Cloud &amp; Social** | Google Drive API (`drive.file`) · Firebase Auth &amp; Firestore |
| **Updates** | Signed NSIS installer · Ed25519 auto-updater |
| **Platform** | Windows 10 / 11 (x64) |

<br/>

<div align="center">

<p><img src=".github/assets/divider.svg" alt="" width="100%" /></p>

<sub>
  <a href="https://github.com/AnuragSharma944/Cinder/releases/latest">Releases</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://cinder-api-lilac.vercel.app/privacy">Privacy Policy</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="THIRD_PARTY_NOTICES.md">Third-Party Notices</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://github.com/AnuragSharma944/Cinder/issues">Issues</a>
</sub>

<br/><br/>

<sub>
  Cinder ships zero preloaded download sources and only manages games you own or install yourself.<br/>
  Made by <a href="https://github.com/AnuragSharma944">Anurag Sharma</a>.
</sub>

<br/>

</div>
