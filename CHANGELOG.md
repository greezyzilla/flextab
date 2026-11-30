# Changelog

## [0.3.0](https://github.com/greezyzilla/flextab/compare/v0.2.0...v0.3.0) (2026-11-30)


### Features

* **auth:** offer to finish an unfinished sign-up from a refused email sign-in ([22e522e](https://github.com/greezyzilla/flextab/commit/22e522ec48dfc698f8eb75a7301f72040a8810a8))


### Bug Fixes

* **release:** keep waiting for Mozilla's signature through a 401 ([7373ae0](https://github.com/greezyzilla/flextab/commit/7373ae03dcb2c327be2d40b72d212f798cfcbf9b))

## [0.2.0](https://github.com/greezyzilla/flextab/compare/v0.1.3...v0.2.0) (2026-11-29)


### Features

* **auth:** confirm with the mailed code before deleting the account or unlinking ([cf17235](https://github.com/greezyzilla/flextab/commit/cf172354d7f731bb7ebe5b91246f8a6394165fe2))
* **auth:** finish an email sign-up with the emailed code ([47e3eb2](https://github.com/greezyzilla/flextab/commit/47e3eb20550a503f9e23ef3a751270602440437b))
* **ui:** a one-time code as six boxes, starting with the sign-up code ([be8fbdb](https://github.com/greezyzilla/flextab/commit/be8fbdb5f26fb99de01c9623f664fd1ef82835b0))


### Bug Fixes

* **auth:** a page refreshing without the worker uses the stored pair ([0127701](https://github.com/greezyzilla/flextab/commit/012770196f3db5afc168e6685677de8af5d9cf35))
* **auth:** link a provider through the worker with a verifier, like sign-in ([74fcab7](https://github.com/greezyzilla/flextab/commit/74fcab743af8ee6fb657548851ed1aa452178845))
* **auth:** say an email wait in minutes or hours, not seconds ([56df317](https://github.com/greezyzilla/flextab/commit/56df317ce7d18bfcece3f0fcb053259933fb574f))
* **billing:** read a checkout return only for a checkout started here ([84f6e09](https://github.com/greezyzilla/flextab/commit/84f6e09af2f9417ab30e2449c2b476aabaf16803))
* **favicons:** never request a favicon URL from tab data ([6f36e23](https://github.com/greezyzilla/flextab/commit/6f36e231a14b0fdcb0c99228e1d909f3621d99cf))

## [0.1.3](https://github.com/greezyzilla/flextab/compare/v0.1.2...v0.1.3) (2026-11-28)


### Bug Fixes

* **auth:** a refreshed token in another context is not a sign-in ([f03704d](https://github.com/greezyzilla/flextab/commit/f03704daba2d1b802a0579e5dba15324083bcd39))
* **auth:** refresh the session only in the background worker ([40a4ecf](https://github.com/greezyzilla/flextab/commit/40a4ecff2e86bae97c4aa87a68fa6f9c3575328f))
* clear the AMO validator warnings that come from our own code ([3f27d50](https://github.com/greezyzilla/flextab/commit/3f27d50f232fb3f8514ce22ffef4be1b3222f5b7))
* **release:** send the license AMO requires with every listed version ([918a403](https://github.com/greezyzilla/flextab/commit/918a403ecf9b34fba77629c8fee7496775ebb2e5))
* say a new password signs out only the other devices ([d307623](https://github.com/greezyzilla/flextab/commit/d307623b74e6df12fda0b6a9a40a026849227464))
* stop shipping the whole package.json inside the new tab page ([34baa8c](https://github.com/greezyzilla/flextab/commit/34baa8c7888594861a68cf37a24d84b4682e8cda))
* **sync:** keep saves made in other contexts while a sync result is applied ([7571003](https://github.com/greezyzilla/flextab/commit/757100317dccc1d2c12861071bbc61b9c21a3016))
* **sync:** keep the upload gate open when a page starts or stops ([f29bed9](https://github.com/greezyzilla/flextab/commit/f29bed9b0ceebb5afe967f108501569ecd73f333))
* **sync:** show "Sync error" only when an upload failed ([2250617](https://github.com/greezyzilla/flextab/commit/2250617ad5b9174fb44310b783b97028cc05184a))
* **sync:** stop treating an untouched item as changed on the server ([c485376](https://github.com/greezyzilla/flextab/commit/c4853769dcd8133e97b958fb2bfb2dbb3c402060))

## [0.1.2](https://github.com/greezyzilla/flextab/compare/v0.1.1...v0.1.2) (2026-11-24)


### Tests

* **contrast:** give the hue sweeps 60 s instead of the default 15 s ([2e1a1a4](https://github.com/greezyzilla/flextab/commit/2e1a1a42dc81b8c1ffc4f935abf7ebb16d0b216f))

## [0.1.1](https://github.com/greezyzilla/flextab/compare/v0.1.0...v0.1.1) (2026-11-24)


### Bug Fixes

* **toolbar:** fetch the toolbar icon files by a path Firefox resolves ([ec45df7](https://github.com/greezyzilla/flextab/commit/ec45df738f854e776fb1a3df785b73c3d16905aa))
