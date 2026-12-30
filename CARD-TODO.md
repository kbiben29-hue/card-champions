# Card automation to-do list

Tell Claude: **"go down the card to-do list"**. It does the next open job, crosses it off and stops. How many jobs at a time is whatever uses the fewest tokens.

The numbers are how many lines of card text are left in that job.

**94 of 214 jobs done. 2831 of 4188 cards (68%) need nothing more.** Kris's goal for now is 75%: 310 cards to go.

For Claude, each time:

1. `npm run todo` prints the next job with only the lines to fix. Don't read the card data or this whole file.
2. Fix them in `src/engine/text.ts` / `engine.ts`, preferring a general pattern over one card's wording. Add a test.
3. `npm test`, then `npm run sim -- 60` (must finish without errors).
4. `npm run todo -- done` (add the number for a shared rule or a fix: `-- done R3`, `-- done F1`). It recounts and crosses off. Never tick by hand.
5. Commit this file with the code and push.
6. How many per go (Kris's request): whatever is cheapest in tokens. Do jobs together when they touch the same code or text (say which and why); do a single one when the next needs different code to be read.

- A card that works through special code, or can only be done by hand, goes in `HANDLED` in `tools/todo.ts` with the reason.
- When a shared rule works, teach the checker in the same commit (`LIVE_…` lists in `tools/todo.ts`), then cross it off. Odd cards it doesn't cover move to their own card's job.
- A shared rule too big for one go: do the most common wordings first (they are listed first), update the checker and leave it open with the smaller number.
- The checker sees text the game skips. It can't see text that is read wrongly, so the tests matter.
- When a villain is finished, also check it sets up, wins and loses as its cards say.

## 1. Shared rules (17/17)

One engine change each, and every card that uses the rule starts working. The number is how many card lines it covers.

- [x] **R1** ~~Start / end of phases, rounds and turns~~
- [x] **R2** ~~Changing form and recovering~~
- [x] **R3** ~~Defending~~
- [x] **R4** ~~Something is defeated or leaves play~~
- [x] **R5** ~~Your hero or ally attacks, thwarts or uses a basic power~~
- [x] **R6** ~~An enemy attacks, schemes or activates~~
- [x] **R7** ~~Damage, healing and status cards~~
- [x] **R8** ~~Threat placed on or removed from a scheme~~
- [x] **R9** ~~Cards played, spent, drawn, discarded, revealed, engaged, counters…~~
- [x] **R10** ~~Costs before the "→" that are not charged~~
- [x] **R11** ~~Abilities the reader misses because of how they are printed~~
- [x] **R12** ~~Who may play it, and how many~~
- [x] **R13** ~~Cheaper cards and doubled resources~~
- [x] **R14** ~~Stat bonuses that depend on something~~
- [x] **R15** ~~Keywords and traits gained~~
- [x] **R16** ~~"Cannot", "can only" and "must" rules~~
- [x] **R17** ~~Damage reduction, ignoring guard or crisis, "treat as"~~

## Fixes first (0/5)

Found by playing every villain, not by reading cards. These come before more cards.

- [ ] **F1** Some villains are shuffled up with another box's cards of the same name
  - setsNamed() in data.ts matches by name only: Loki also gets the whole Enchantress villain set (Trickster Takeover), Sinister Six gets Fear No Evil's Electro set, Enchantress also gets The Mad Titan's Shadow's Enchantress modular. Own-pack sets first; "named" villains in Contents are not sets. Test the sets of these three and that no other scenario changed
- [ ] **F2** Several villains at once, and the active counter
  - only the first villain is put into play, so beating that one wins the game: Wrecking Crew, Sinister Six, Four Horsemen, Tower Defense. Needs several villains per area, the active counter picking who activates, and winning only when the card says so. Split it; old saves must load. Mansion Attack (villain deck) and Kang belong to their own jobs
- [ ] **F3** "When this scheme would be completed, … instead"
  - the `completing` event exists; Tower Defense never triggers and the rest are partly by hand: 21098b, 21099b, 39002b, 40121b, 50104b (55033b with God of Lies)
- [ ] **F4** Check how each villain sets up, wins and loses
  - one table-driven test per scenario: villain(s), schemes, starting threat, cards put into play by Setup. Start with the ones the autoplayer loses by round 2-3: Kingpin, Stryfe, Spiral, Mojo. It plays badly, so a fast loss is a clue, not proof
- [ ] **F5** Old saved games still load
  - no test covers this: keep a small saved game from an older version as a fixture, load it and play on

## 2. Heroes (71/71)

Most famous first. Each one covers the hero, their cards, obligation and nemesis.

- [x] **H-spider_man** ~~Spider-Man (Peter Parker)~~
- [x] **H-iron_man** ~~Iron Man (Tony Stark)~~
- [x] **H-captain_america** ~~Captain America (Steve Rogers)~~
- [x] **H-hulk** ~~Hulk (Bruce Banner)~~
- [x] **H-thor** ~~Thor (Odinson)~~
- [x] **H-wolverine** ~~Wolverine (Logan)~~
- [x] **H-black_widow** ~~Black Widow (Natasha Romanoff)~~
- [x] **H-black_panther** ~~Black Panther (T'Challa)~~
- [x] **H-deadpool** ~~Deadpool (Wade Wilson)~~
- [x] **H-doctor_strange** ~~Doctor Strange (Stephen Strange)~~
- [x] **H-captain_marvel** ~~Captain Marvel (Carol Danvers)~~
- [x] **H-spider_man_morales** ~~Spider-Man (Miles Morales)~~
- [x] **H-hawkeye** ~~Hawkeye (Clint Barton)~~
- [x] **H-scw** ~~Scarlet Witch (Wanda Maximoff)~~
- [x] **H-vnm** ~~Venom (Flash Thompson)~~
- [x] **H-groot** ~~Groot (Groot)~~
- [x] **H-rocket** ~~Rocket Raccoon (Rocket Raccoon)~~
- [x] **H-stld** ~~Star-Lord (Peter Quill)~~
- [x] **H-gam** ~~Gamora (Gamora)~~
- [x] **H-drax** ~~Drax (Drax)~~
- [x] **H-storm** ~~Storm (Ororo Munroe)~~
- [x] **H-cyclops** ~~Cyclops (Scott Summers)~~
- [x] **H-phoenix** ~~Phoenix (Jean Grey)~~
- [x] **H-ant** ~~Ant-Man (Scott Lang)~~
- [x] **H-daredevil** ~~Daredevil (Matt Murdock)~~
- [x] **H-vision** ~~Vision (Vision)~~
- [x] **H-falcon** ~~Falcon (Sam Wilson)~~
- [x] **H-winter_soldier** ~~Winter Soldier (Bucky Barnes)~~
- [x] **H-ms_marvel** ~~Ms. Marvel (Kamala Khan)~~
- [x] **H-she_hulk** ~~She-Hulk (Jennifer Walters)~~
- [x] **H-nick_fury** ~~Nick Fury (Nick Fury)~~
- [x] **H-gambit** ~~Gambit (Remy LeBeau)~~
- [x] **H-rogue** ~~Rogue (Anna Marie)~~
- [x] **H-magneto** ~~Magneto (Erik Lehnsherr)~~
- [x] **H-nightcrawler** ~~Nightcrawler (Kurt Wagner)~~
- [x] **H-ghost_spider** ~~Ghost-Spider (Gwen Stacy)~~
- [x] **H-wsp** ~~Wasp (Nadia Van Dyne)~~
- [x] **H-qsv** ~~Quicksilver (Pietro Maximoff)~~
- [x] **H-nebu** ~~Nebula (Nebula)~~
- [x] **H-valk** ~~Valkyrie (Brunnhilde)~~
- [x] **H-warm** ~~War Machine (James Rhodes)~~
- [x] **H-iceman** ~~Iceman (Bobby Drake)~~
- [x] **H-colossus** ~~Colossus (Piotr Rasputin)~~
- [x] **H-cable** ~~Cable (Nathan Summers)~~
- [x] **H-psylocke** ~~Psylocke (Betsy Braddock)~~
- [x] **H-jubilee** ~~Jubilee (Jubilation Lee)~~
- [x] **H-x23** ~~X-23 (Laura Kinney)~~
- [x] **H-shadowcat** ~~Shadowcat (Kitty Pryde)~~
- [x] **H-angel** ~~Angel (Warren Worthington III)~~
- [x] **H-elektra** ~~Elektra (Elektra Natchios)~~
- [x] **H-luke_cage** ~~Luke Cage (Luke Cage)~~
- [x] **H-jessica_jones** ~~Jessica Jones (Jessica Jones)~~
- [x] **H-iron_fist** ~~Iron Fist (Danny Rand)~~
- [x] **H-warlock** ~~Adam Warlock (Adam Warlock)~~
- [x] **H-nova** ~~Nova (Sam Alexander)~~
- [x] **H-spider_woman** ~~Spider-Woman (Jessica Drew)~~
- [x] **H-black_panther_shuri** ~~Black Panther (Shuri)~~
- [x] **H-silk** ~~Silk (Cindy Moon)~~
- [x] **H-ironheart** ~~Ironheart (Riri Williams)~~
- [x] **H-hercules** ~~Hercules (Hercules)~~
- [x] **H-bishop** ~~Bishop (Lucas Bishop)~~
- [x] **H-domino** ~~Domino (Neena Thurman)~~
- [x] **H-magik** ~~Magik (Illyana Rasputin)~~
- [x] **H-spectrum** ~~Spectrum (Monica Rambeau)~~
- [x] **H-maria_hill** ~~Maria Hill (Maria Hill)~~
- [x] **H-tigra** ~~Tigra (Greer Nelson)~~
- [x] **H-hulkling** ~~Hulkling (Teddy Altman)~~
- [x] **H-wonder_man** ~~Wonder Man (Simon Williams)~~
- [x] **H-echo** ~~Echo (Maya Lopez)~~
- [x] **H-spiderham** ~~Spider-Ham (Peter Porker)~~
- [x] **H-spdr** ~~SP//dr Suit (Peni Parker)~~

## 3. Aspect and basic cards (6/26)

The cards any hero can put in a deck.

- [x] **A-aggression-a-c** ~~Aggression A-C~~
- [x] **A-aggression-d-h** ~~Aggression D-H~~
- [x] **A-aggression-i-p** ~~Aggression I-P~~
- [x] **A-aggression-q-s** ~~Aggression Q-S~~
- [x] **A-aggression-t-z** ~~Aggression T-Z~~
- [x] **A-justice-a-c** ~~Justice A-C~~
- [ ] **A-justice-d-h** Justice D-H · 6
- [ ] **A-justice-i-p** Justice I-P · 11
- [ ] **A-justice-q-s** Justice Q-S · 16
- [ ] **A-justice-t-z** Justice T-Z · 7
- [ ] **A-basic-a-c** Basic A-C · 22
- [ ] **A-basic-d-h** Basic D-H · 27
- [ ] **A-basic-i-p** Basic I-P · 24
- [ ] **A-basic-q-s** Basic Q-S · 19
- [ ] **A-basic-t-z** Basic T-Z · 11
- [ ] **A-leadership-a-c** Leadership A-C · 18
- [ ] **A-leadership-d-h** Leadership D-H · 10
- [ ] **A-leadership-i-p** Leadership I-P · 26
- [ ] **A-leadership-q-s** Leadership Q-S · 19
- [ ] **A-leadership-t-z** Leadership T-Z · 12
- [ ] **A-protection-a-c** Protection A-C · 5
- [ ] **A-protection-d-h** Protection D-H · 4
- [ ] **A-protection-i-p** Protection I-P · 23
- [ ] **A-protection-q-s** Protection Q-S · 9
- [ ] **A-protection-t-z** Protection T-Z · 6
- [ ] **A-pool-a-z** 'Pool A-Z · 23

## 4. Villains (0/60)

In release order, each with the sets it always uses and its recommended modular sets.

- [ ] **S-standard** Standard and Expert sets · 18
- [ ] **S-rhino** The Break-In! (Core Set) · 1
- [ ] **S-klaw** Underground Distribution (Core Set) · 1
- [ ] **S-ultron** The Crimson Cowl (Core Set) · 3
- [ ] **S-risky_business** Hostile Takeover (The Green Goblin) · 9
- [ ] **S-mutagen_formula** Unleashing the Mutagen (The Green Goblin) · 15
- [ ] **S-wrecking_crew** Breakout (The Wrecking Crew) · 85
- [ ] **S-crossbones** Attack on Mount Athena (The Rise of Red Skull) · 12
- [ ] **S-absorbing_man** None Shall Pass (The Rise of Red Skull) · 6
- [ ] **S-taskmaster** Hunting Down Heroes (The Rise of Red Skull) · 8
- [ ] **S-zola** The Island of Dr. Zola (The Rise of Red Skull) · 9
- [ ] **S-red_skull** The Rise of Red Skull (The Rise of Red Skull) · 16
- [ ] **S-kang** Kang's Arrival (The Once and Future Kang) · 57
- [ ] **S-brotherhood_of_badoon** Terrestrial Invasion (The Galaxy's Most Wanted) · 9
- [ ] **S-infiltrate_the_museum** The Grand Collection (The Galaxy's Most Wanted) · 20
- [ ] **S-escape_the_museum** The Missing Milano (The Galaxy's Most Wanted) · 8
- [ ] **S-nebula** The Art of Evasion (The Galaxy's Most Wanted) · 14
- [ ] **S-ronan** Interception Imminent (The Galaxy's Most Wanted) · 5
- [ ] **S-ebony_maw** Attack on Knowhere (The Mad Titan's Shadow) · 13
- [ ] **S-tower_defense** Under Siege (The Mad Titan's Shadow) · 18
- [ ] **S-thanos** The Infinity Stones (The Mad Titan's Shadow) · 16
- [ ] **S-hela** Odin's Torment (The Mad Titan's Shadow) · 19
- [ ] **S-loki** All Hail King Loki (The Mad Titan's Shadow) · 20
- [ ] **S-the_hood** Making Connections (The Hood) · 12
- [ ] **S-sandman** Hapless Pedestrians (Sinister Motives) · 20
- [ ] **S-venom** "Leave Us Alone!" (Sinister Motives) · 10
- [ ] **S-mysterio** Maze of Mirrors (Sinister Motives) · 20
- [ ] **S-sinister_six** Sinister Synchronization (Sinister Motives) · 46
- [ ] **S-sabretooth** Stalked by Sabretooth (Mutant Genesis) · 15
- [ ] **S-project_wideawake** Night of the Sentinels (Mutant Genesis) · 19
- [ ] **S-master_mold** The Sentinel Factory (Mutant Genesis) · 15
- [ ] **S-mansion_attack** The Brotherhood Strikes! (Mutant Genesis) · 19
- [ ] **S-magneto_villain** Asteroid M (Mutant Genesis) · 24
- [ ] **S-magog** Melee in the Mojo-seum (Mojo Mania) · 15
- [ ] **S-spiral** Across the Mojoverse (Mojo Mania) · 17
- [ ] **S-mojo** MojoMania (Mojo Mania) · 12
- [ ] **S-morlock_siege** Knock, Knock (NeXt Evolution) · 17
- [ ] **S-on_the_run** Gotta Get Away (NeXt Evolution) · 13
- [ ] **S-juggernaut** The Unstoppable Juggernaut (NeXt Evolution) · 21
- [ ] **S-mister_sinister** Sinister Intent (NeXt Evolution) · 16
- [ ] **S-stryfe** Uncontrollable Power (NeXt Evolution) · 23
- [ ] **S-unus** Hunting Gene Traitors (Age of Apocalypse) · 5
- [ ] **S-four_horsemen** The Horsemen of Apocalypse (Age of Apocalypse) · 28
- [ ] **S-apocalypse** The Age of Apocalypse (Age of Apocalypse) · 22
- [ ] **S-dark_beast** Dark Beast's Bogus Journey (Age of Apocalypse) · 5
- [ ] **S-en_sabah_nur** En Sabah Nur's Pyramid (Age of Apocalypse) · 33
- [ ] **S-black_widow_villain** The Widow's Web (Agents of S.H.I.E.L.D.) · 14
- [ ] **S-batroc** Infiltrate A.I.M. Island Embassy (Agents of S.H.I.E.L.D.) · 11
- [ ] **S-m.o.d.o.k.** Upgrading Adaptoids (Agents of S.H.I.E.L.D.) · 45
- [ ] **S-thunderbolts** Apprehending Rogue Agents (Agents of S.H.I.E.L.D.) · 22
- [ ] **S-baron_zemo** Zemo's Manipulations (Agents of S.H.I.E.L.D.) · 64
- [ ] **S-enchantress_villain** Prime Real Estate (Trickster Takeover) · 41
- [ ] **S-kingpin** The King's Gambit (Fear No Evil) · 33
- [ ] **S-iron_man_leader** Iron Man (Registration) (Civil War) · 9
- [ ] **S-captain_marvel_leader** Captain Marvel (Registration) (Civil War) · 10
- [ ] **S-captain_america_leader** Captain America (Resistance) (Civil War) · 9
- [ ] **S-spider_woman_leader** Spider-Woman (Resistance) (Civil War) · 11
- [ ] **S-she_hulk_leader** She-Hulk (Registration) (Synthezoid Smackdown) · 6
- [ ] **S-vision_leader** Vision (Resistance) (Synthezoid Smackdown) · 20
- [ ] **S-god_of_lies** Mischief and Mayhem (Trickster Takeover) · 73

## 5. Modular sets and everything else (0/35)

By the box they came in: whatever no villain above already covers.

- [ ] **M-core** Core Set · 3
- [ ] **M-gob** The Green Goblin · 8
- [ ] **M-ron** Ronan Modular Set · 5
- [ ] **M-trors** The Rise of Red Skull · 3
- [ ] **M-toafk** The Once and Future Kang · 13
- [ ] **M-gmw** The Galaxy's Most Wanted · 25
- [ ] **M-mts** The Mad Titan's Shadow · 15
- [ ] **M-hood** The Hood · 27
- [ ] **M-sm** Sinister Motives · 45
- [ ] **M-nova** Nova · 4
- [ ] **M-ironheart** Ironheart · 4
- [ ] **M-spiderham** Spider-Ham · 2
- [ ] **M-spdr** SP//dr · 5
- [ ] **M-mut_gen** Mutant Genesis · 28
- [ ] **M-wolv** Wolverine · 1
- [ ] **M-storm** Storm · 3
- [ ] **M-gambit** Gambit · 4
- [ ] **M-rogue** Rogue · 4
- [ ] **M-mojo** Mojo Mania · 34
- [ ] **M-next_evol** NeXt Evolution · 23
- [ ] **M-deadpool** Deadpool · 6
- [ ] **M-aoa** Age of Apocalypse · 74
- [ ] **M-iceman** Iceman · 3
- [ ] **M-jubilee** Jubilee · 5
- [ ] **M-ncrawler** Nightcrawler · 4
- [ ] **M-magneto** Magneto · 3
- [ ] **M-aos** Agents of S.H.I.E.L.D. · 23
- [ ] **M-bp** Black Panther · 1
- [ ] **M-silk** Silk · 3
- [ ] **M-falcon** Falcon · 4
- [ ] **M-winter** Winter Soldier · 4
- [ ] **M-cw** Civil War · 66
- [ ] **M-synthezoid** Synthezoid Smackdown · 14
- [ ] **M-hercules** Hercules · 1
- [ ] **M-fne** Fear No Evil · 128
