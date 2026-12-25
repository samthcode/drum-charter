# Drum sounds

The recordings here were cut, mixed, levelled and encoded for DrumCharter by
[`scripts/build-sounds.py`](../../scripts/build-sounds.py) from the libraries below. Settings shows the
same credits (`src/lib/playback/credits.ts`): keep the two together. Licence texts are in
[`licences/`](licences/).

| Folder    | Source                                                                                                    | By                                            | Licence                                                   |
| --------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------- |
| `studio`  | [DRSKit](https://drumgizmo.org/wiki/doku.php?id=kits:drskit), china from the MuldjordKit                  | Jes Eiler at DRSDrums, and the DrumGizmo team | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `heavy`   | [MuldjordKit](https://drumgizmo.org/wiki/doku.php?id=kits:muldjordkit), pedal and cross-stick from DRSKit | Lars Muldjord, provided by DrumGizmo.org      | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `jazz`    | [Virtuosity Drums](https://versilian-studios.com/virtuosity-drums/)                                       | Versilian Studios and Karoryfer Samples       | CC0 1.0                                                   |
| `vintage` | [Big Rusty Drums](https://shop.karoryfer.com/pages/free-samples)                                          | Karoryfer Samples                             | CC0 1.0                                                   |
| `brushes` | [Swirly Drums](https://shop.karoryfer.com/pages/free-samples)                                             | Karoryfer Samples                             | CC0 1.0                                                   |
| `shared`  | Mallet rolls from Big Rusty Drums, cowbell from Virtuosity Drums                                          | As above                                      | CC0 1.0                                                   |

The files were downloaded from the `sfzinstruments` mirrors on GitHub, and each licence was checked against its
author's own page in December 2026.

## What was changed

Every recording is a new mix of the library's microphones, lined up in time, filtered, trimmed, faded and
levelled. A few sounds the libraries lack were made from the same kit:

- **Rimshots** in `studio` and `heavy` layer DRSKit's rim stroke under a hard snare stroke.
- **Splashes** in `studio`, `heavy`, `jazz` and `vintage` are that kit's crash, retuned to the size of a splash.
- **Middle toms** in `studio` and `jazz` are the high tom retuned, as is the lowest tom in `jazz`.
- **Foot splashes** in `studio` and `heavy` are soft open hi-hat strokes with the stick rounded off.
- **The buzz** in `brushes` is a stir of the brush on the snare.
