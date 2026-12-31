# azgaar-to-kanka

Import a world from [Azgaar's Fantasy Map Generator](https://azgaar.github.io/Fantasy-Map-Generator/) into [Kanka](https://kanka.io).

![An imported world in Kanka](docs/kanka.png)

From a `.map` file it creates:

- a Kanka map with a biome base image and a political layer, both without labels
- a location per state, with its borders as clickable areas on the map
- a location and pin per capital (or per town with `--towns all`)

Everything is private until you pass `--public` or change it in Kanka.

Latest tested:

[![Tested with Azgaar](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/TheFehr/azgaar-to-kanka/badges/azgaar.json)](https://github.com/TheFehr/azgaar-to-kanka/blob/badges/tested-versions.md)
[![Tested with Kanka CE](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/TheFehr/azgaar-to-kanka/badges/kanka.json)](https://github.com/TheFehr/azgaar-to-kanka/blob/badges/tested-versions.md)

Tested automatically against the latest release of Kanka Community Edition and the two before it. The [tested versions](https://github.com/TheFehr/azgaar-to-kanka/blob/badges/tested-versions.md) list what each release was tested with.

## Usage

You need Node 20+ and Chromium for Playwright (`npx playwright-core install chromium`, or point `A2K_CHROMIUM` at a binary).

```sh
export KANKA_TOKEN=...   # Kanka > Settings > API

# dry run: renders and prints what would happen, writes nothing to Kanka
npx azgaar-to-kanka my-world.map --preview ./preview

# import
npx azgaar-to-kanka my-world.map --campaign 12345 --apply
```

No world at hand? Use `--seed 424242` instead of a file to import a generated one.

For a self-hosted Kanka, add `--api-url https://<your-api-host>/1.0`. Run with `--help` for all options.

## Re-running

Run the same command again to update the same map, from any machine. The importer finds the map by the `azgaar-id` property it put on it (Azgaar's own id for the world) and keeps track of what it created in an admin-only post on the map, "azgaar-to-kanka state". Leave both in place.

Locations are never overwritten, so what you write on them stays. A location you delete is created again. Borders and pins created by the importer are updated or removed to match the map file.

Add `--campaign` and `KANKA_TOKEN` to a dry run to see what an update would do.

## Notes

- **Not yet tested against kanka.io.**
- State borders need a **premium campaign**: Kanka doesn't draw area markers otherwise. Non-premium campaigns also get only one marker group.
- The default request rate is 30/minute, kanka.io's limit. Subscribers can use `--rpm 90`. `--towns all` on a big world takes a long time.
- Kanka plans limit upload size and map features. Use `--width` for smaller images.
- Layer images have no direct upload endpoint, so the importer uploads them through a temporary private note and deletes the note again.
- The world is loaded in Azgaar itself, in a headless browser (`--azgaar-url` to use your own instance).

## Development

```sh
npm ci
npm test                            # unit tests

test/integration/kanka.sh up        # latest tested Kanka in Docker (or KANKA_VERSION=3.17 ...)
npm run test:integration            # importer against that Kanka
npm run test:e2e                    # full CLI run: live Azgaar + Chromium + Kanka
test/integration/kanka.sh down
```

To run the end-to-end test against the pinned Azgaar that CI uses instead of the live site:

```sh
test/integration/kanka.sh up
test/integration/azgaar.sh up
AZGAAR_URL=http://localhost:18090/ npm run test:e2e
test/integration/azgaar.sh down
test/integration/kanka.sh down
```

`api.localhost` has to resolve to `127.0.0.1` (it does out of the box on most systems).

## Versioning

The version follows the Azgaar release this package was last tested with: `1.164.x` goes with Azgaar 1.164. The last number is this package's own counter, so every change here, including a breaking one, only raises that. Breaking changes are called out in the release notes.

Every new Azgaar version that passes the tests gets a release. A new major or minor version makes it `<major>.<minor>.0`; an Azgaar patch raises the last number like any other change. Releases are made automatically every night if something changed.

## License

MIT. Not affiliated with Kanka or Azgaar.
