# Card automation to-do list

Tell Claude: **"go down the card to-do list"**. It does the next open job, crosses it off and stops. How many jobs at a time is whatever uses the fewest tokens.

The numbers are how many lines of card text are left in that job.

**3 of 209 jobs done. 903 of 4187 cards (22%) need nothing more.**

For Claude, each time:

1. `npm run todo` prints the next job with only the lines to fix. Don't read the card data or this whole file.
2. Fix them in `src/engine/text.ts` / `engine.ts`, preferring a general pattern over one card's wording. Add a test.
3. `npm test`, then `npm run sim -- 60` (must finish without errors).
4. `npm run todo -- done` (add the number for a shared rule: `-- done R3`). It recounts and crosses off. Never tick by hand.
5. Commit this file with the code and push.
6. How many per go (Kris's request): whatever is cheapest in tokens. Do jobs together when they touch the same code or text (say which and why); do a single one when the next needs different code to be read.

- A card that works through special code, or can only be done by hand, goes in `HANDLED` in `tools/todo.ts` with the reason.
- When a shared rule works, teach the checker in the same commit (`LIVE_…` lists in `tools/todo.ts`), then cross it off. Odd cards it doesn't cover move to their own card's job.
- A shared rule too big for one go: do the most common wordings first (they are listed first), update the checker and leave it open with the smaller number.
- The checker sees text the game skips. It can't see text that is read wrongly, so the tests matter.

## 1. Shared rules (3/17)

One engine change each, and every card that uses the rule starts working. The number is how many card lines it covers.

- [x] **R1** ~~Start / end of phases, rounds and turns~~
- [x] **R2** ~~Changing form and recovering~~
- [x] **R3** ~~Defending~~
- [ ] **R4** Something is defeated or leaves play · 165
  - fire from the defeat / discard-from-play code; includes "would be defeated"
- [ ] **R5** Your hero or ally attacks, thwarts or uses a basic power · 165
  - afterAttack() in engine.ts is an empty stub today
- [ ] **R6** An enemy attacks, schemes or activates · 343
  - today only forced "When X attacks / schemes" on the enemy itself fires; "After X attacks you" never does
- [ ] **R7** Damage, healing and status cards · 79
  - in damage(), heal() and setStatus()
- [ ] **R8** Threat placed on or removed from a scheme · 47
  - in placeThreat / removeThreat; the threatPlaced window exists but is never opened
- [ ] **R9** Cards played, spent, drawn, discarded, revealed, engaged, counters… · 199
  - also fix: "After you play <another kind of card>" currently fires when this card itself is played
- [ ] **R10** Costs before the "→" that are not charged · 396
  - deal / take damage, discard, "spend N", exhaust another card: payAbility() and canPayCost() skip Cost k:"other", so these are free today. Playing an event never calls payAbility() at all, so even its "exhaust your hero" is free
- [ ] **R11** Abilities the reader misses because of how they are printed · 80
  - named abilities ("Healing Factor - Response:"), "When Revealed (Name):", a missing colon, abilities given to another card
- [ ] **R12** Who may play it, and how many · 258
  - Play only if…, Max 1 per player / enemy / ally, Requirement (…): playProblem()
- [ ] **R13** Cheaper cards and doubled resources · 58
  - The Power of Justice etc.: resourcesOf / affordable / autoPay / spend need to know the card being paid for
- [ ] **R14** Stat bonuses that depend on something · 197
  - "+1 ATK for each…", "while you have…", "each enemy gets…", "-1 ATK": stat(), handSize(), ally limit
- [ ] **R15** Keywords and traits gained · 419
  - "attacks gain piercing / overkill", "gains the Aerial trait", "while … gains guard", Teamwork: kw() and hasTrait()
- [ ] **R16** "Cannot", "can only" and "must" rules · 194
  - cannot take damage / be defeated / ready / leave play, must defend…
- [ ] **R17** Damage reduction, ignoring guard or crisis, "treat as" · 67
  - damage(), thwartTargets(), attackTargets()

## 2. Heroes (0/71)

Most famous first. Each one covers the hero, their cards, obligation and nemesis.

- [ ] **H-spider_man** Spider-Man (Peter Parker) · 3
- [ ] **H-iron_man** Iron Man (Tony Stark) · 4
- [ ] **H-captain_america** Captain America (Steve Rogers) · 5
- [ ] **H-hulk** Hulk (Bruce Banner) · 1
- [ ] **H-thor** Thor (Odinson) · 5
- [ ] **H-wolverine** Wolverine (Logan) · 8
- [ ] **H-black_widow** Black Widow (Natasha Romanoff) · 7
- [ ] **H-black_panther** Black Panther (T'Challa) · 4
- [ ] **H-deadpool** Deadpool (Wade Wilson) · 11
- [ ] **H-doctor_strange** Doctor Strange (Stephen Strange) · 14
- [ ] **H-captain_marvel** Captain Marvel (Carol Danvers) · 4
- [ ] **H-spider_man_morales** Spider-Man (Miles Morales) · 5
- [ ] **H-hawkeye** Hawkeye (Clint Barton) · 6
- [ ] **H-scw** Scarlet Witch (Wanda Maximoff) · 15
- [ ] **H-vnm** Venom (Flash Thompson) · 12
- [ ] **H-groot** Groot (Groot) · 6
- [ ] **H-rocket** Rocket Raccoon (Rocket Raccoon) · 8
- [ ] **H-stld** Star-Lord (Peter Quill) · 7
- [ ] **H-gam** Gamora (Gamora) · 6
- [ ] **H-drax** Drax (Drax) · 4
- [ ] **H-storm** Storm (Ororo Munroe) · 12
- [ ] **H-cyclops** Cyclops (Scott Summers) · 10
- [ ] **H-phoenix** Phoenix (Jean Grey) · 10
- [ ] **H-ant** Ant-Man (Scott Lang) · 8
- [ ] **H-daredevil** Daredevil (Matt Murdock) · 15
- [ ] **H-vision** Vision (Vision) · 11
- [ ] **H-falcon** Falcon (Sam Wilson) · 18
- [ ] **H-winter_soldier** Winter Soldier (Bucky Barnes) · 5
- [ ] **H-ms_marvel** Ms. Marvel (Kamala Khan) · 13
- [ ] **H-she_hulk** She-Hulk (Jennifer Walters) · 5
- [ ] **H-nick_fury** Nick Fury (Nick Fury) · 23
- [ ] **H-gambit** Gambit (Remy LeBeau) · 7
- [ ] **H-rogue** Rogue (Anna Marie) · 10
- [ ] **H-magneto** Magneto (Erik Lehnsherr) · 11
- [ ] **H-nightcrawler** Nightcrawler (Kurt Wagner) · 15
- [ ] **H-ghost_spider** Ghost-Spider (Gwen Stacy) · 11
- [ ] **H-wsp** Wasp (Nadia Van Dyne) · 9
- [ ] **H-qsv** Quicksilver (Pietro Maximoff) · 8
- [ ] **H-nebu** Nebula (Nebula) · 16
- [ ] **H-valk** Valkyrie (Brunnhilde) · 11
- [ ] **H-warm** War Machine (James Rhodes) · 4
- [ ] **H-iceman** Iceman (Bobby Drake) · 15
- [ ] **H-colossus** Colossus (Piotr Rasputin) · 9
- [ ] **H-cable** Cable (Nathan Summers) · 13
- [ ] **H-psylocke** Psylocke (Betsy Braddock) · 18
- [ ] **H-jubilee** Jubilee (Jubilation Lee) · 8
- [ ] **H-x23** X-23 (Laura Kinney) · 14
- [ ] **H-shadowcat** Shadowcat (Kitty Pryde) · 14
- [ ] **H-angel** Angel (Warren Worthington III) · 10
- [ ] **H-elektra** Elektra (Elektra Natchios) · 21
- [ ] **H-luke_cage** Luke Cage (Luke Cage) · 17
- [ ] **H-jessica_jones** Jessica Jones (Jessica Jones) · 18
- [ ] **H-iron_fist** Iron Fist (Danny Rand) · 14
- [ ] **H-warlock** Adam Warlock (Adam Warlock) · 12
- [ ] **H-nova** Nova (Sam Alexander) · 10
- [ ] **H-spider_woman** Spider-Woman (Jessica Drew) · 7
- [ ] **H-black_panther_shuri** Black Panther (Shuri) · 14
- [ ] **H-silk** Silk (Cindy Moon) · 22
- [ ] **H-ironheart** Ironheart (Riri Williams) · 13
- [ ] **H-hercules** Hercules (Hercules) · 19
- [ ] **H-bishop** Bishop (Lucas Bishop) · 9
- [ ] **H-domino** Domino (Neena Thurman) · 23
- [ ] **H-magik** Magik (Illyana Rasputin) · 12
- [ ] **H-spectrum** Spectrum (Monica Rambeau) · 19
- [ ] **H-maria_hill** Maria Hill (Maria Hill) · 27
- [ ] **H-tigra** Tigra (Greer Nelson) · 11
- [ ] **H-hulkling** Hulkling (Teddy Altman) · 8
- [ ] **H-wonder_man** Wonder Man (Simon Williams) · 18
- [ ] **H-echo** Echo (Maya Lopez) · 11
- [ ] **H-spiderham** Spider-Ham (Peter Porker) · 11
- [ ] **H-spdr** SP//dr Suit (SP//dr Suit) · 15

## 3. Aspect and basic cards (0/26)

The cards any hero can put in a deck.

- [ ] **A-aggression-a-c** Aggression A-C · 17
- [ ] **A-aggression-d-h** Aggression D-H · 11
- [ ] **A-aggression-i-p** Aggression I-P · 12
- [ ] **A-aggression-q-s** Aggression Q-S · 9
- [ ] **A-aggression-t-z** Aggression T-Z · 7
- [ ] **A-justice-a-c** Justice A-C · 14
- [ ] **A-justice-d-h** Justice D-H · 26
- [ ] **A-justice-i-p** Justice I-P · 24
- [ ] **A-justice-q-s** Justice Q-S · 16
- [ ] **A-justice-t-z** Justice T-Z · 10
- [ ] **A-leadership-a-c** Leadership A-C · 20
- [ ] **A-leadership-d-h** Leadership D-H · 16
- [ ] **A-leadership-i-p** Leadership I-P · 24
- [ ] **A-leadership-q-s** Leadership Q-S · 22
- [ ] **A-leadership-t-z** Leadership T-Z · 16
- [ ] **A-protection-a-c** Protection A-C · 7
- [ ] **A-protection-d-h** Protection D-H · 9
- [ ] **A-protection-i-p** Protection I-P · 33
- [ ] **A-protection-q-s** Protection Q-S · 12
- [ ] **A-protection-t-z** Protection T-Z · 5
- [ ] **A-basic-a-c** Basic A-C · 24
- [ ] **A-basic-d-h** Basic D-H · 36
- [ ] **A-basic-i-p** Basic I-P · 33
- [ ] **A-basic-q-s** Basic Q-S · 32
- [ ] **A-basic-t-z** Basic T-Z · 14
- [ ] **A-pool-a-z** 'Pool A-Z · 27

## 4. Villains (0/59)

In release order, with the sets each scenario always uses.

- [ ] **S-standard** Standard and Expert sets · 18
- [ ] **S-rhino** The Break-In! (Core Set) · only needs the shared rules
- [ ] **S-klaw** Underground Distribution (Core Set) · only needs the shared rules
- [ ] **S-ultron** The Crimson Cowl (Core Set) · 6
- [ ] **S-risky_business** Hostile Takeover (The Green Goblin) · 16
- [ ] **S-mutagen_formula** Unleashing the Mutagen (The Green Goblin) · 14
- [ ] **S-wrecking_crew** Breakout (The Wrecking Crew) · 85
- [ ] **S-crossbones** Attack on Mount Athena (The Rise of Red Skull) · 13
- [ ] **S-absorbing_man** None Shall Pass (The Rise of Red Skull) · 6
- [ ] **S-taskmaster** Hunting Down Heroes (The Rise of Red Skull) · 8
- [ ] **S-zola** The Island of Dr. Zola (The Rise of Red Skull) · 9
- [ ] **S-red_skull** The Rise of Red Skull (The Rise of Red Skull) · 18
- [ ] **S-kang** Kang's Arrival (The Once and Future Kang) · 56
- [ ] **S-brotherhood_of_badoon** Terrestrial Invasion (The Galaxy's Most Wanted) · 5
- [ ] **S-infiltrate_the_museum** The Grand Collection (The Galaxy's Most Wanted) · 17
- [ ] **S-escape_the_museum** The Missing Milano (The Galaxy's Most Wanted) · 11
- [ ] **S-nebula** The Art of Evasion (The Galaxy's Most Wanted) · 11
- [ ] **S-ronan** Interception Imminent (The Galaxy's Most Wanted) · 8
- [ ] **S-ebony_maw** Attack on Knowhere (The Mad Titan's Shadow) · 15
- [ ] **S-tower_defense** Under Siege (The Mad Titan's Shadow) · 25
- [ ] **S-thanos** The Infinity Stones (The Mad Titan's Shadow) · 15
- [ ] **S-hela** Odin's Torment (The Mad Titan's Shadow) · 19
- [ ] **S-loki** All Hail King Loki (The Mad Titan's Shadow) · 54
- [ ] **S-the_hood** Making Connections (The Hood) · 13
- [ ] **S-sandman** Hapless Pedestrians (Sinister Motives) · 17
- [ ] **S-venom** "Leave Us Alone!" (Sinister Motives) · 17
- [ ] **S-mysterio** Maze of Mirrors (Sinister Motives) · 7
- [ ] **S-sinister_six** Sinister Synchronization (Sinister Motives) · 41
- [ ] **S-sabretooth** Stalked by Sabretooth (Mutant Genesis) · 12
- [ ] **S-project_wideawake** Night of the Sentinels (Mutant Genesis) · 16
- [ ] **S-master_mold** The Sentinel Factory (Mutant Genesis) · 11
- [ ] **S-mansion_attack** The Brotherhood Strikes! (Mutant Genesis) · 20
- [ ] **S-magneto_villain** Asteroid M (Mutant Genesis) · 16
- [ ] **S-magog** Melee in the Mojo-seum (Mojo Mania) · 24
- [ ] **S-spiral** Across the Mojoverse (Mojo Mania) · 16
- [ ] **S-mojo** MojoMania (Mojo Mania) · 15
- [ ] **S-morlock_siege** Knock, Knock (NeXt Evolution) · 14
- [ ] **S-on_the_run** Gotta Get Away (NeXt Evolution) · 16
- [ ] **S-juggernaut** The Unstoppable Juggernaut (NeXt Evolution) · 19
- [ ] **S-mister_sinister** Sinister Intent (NeXt Evolution) · 13
- [ ] **S-stryfe** Uncontrollable Power (NeXt Evolution) · 18
- [ ] **S-unus** Hunting Gene Traitors (Age of Apocalypse) · 5
- [ ] **S-four_horsemen** The Horsemen of Apocalypse (Age of Apocalypse) · 22
- [ ] **S-apocalypse** The Age of Apocalypse (Age of Apocalypse) · 23
- [ ] **S-dark_beast** Dark Beast's Bogus Journey (Age of Apocalypse) · 5
- [ ] **S-en_sabah_nur** En Sabah Nur's Pyramid (Age of Apocalypse) · 29
- [ ] **S-black_widow_villain** The Widow's Web (Agents of S.H.I.E.L.D.) · 11
- [ ] **S-batroc** Infiltrate A.I.M. Island Embassy (Agents of S.H.I.E.L.D.) · 15
- [ ] **S-m.o.d.o.k.** Upgrading Adaptoids (Agents of S.H.I.E.L.D.) · 54
- [ ] **S-thunderbolts** Apprehending Rogue Agents (Agents of S.H.I.E.L.D.) · 21
- [ ] **S-baron_zemo** Zemo's Manipulations (Agents of S.H.I.E.L.D.) · 58
- [ ] **S-god_of_lies** Mischief and Mayhem (Trickster Takeover) · 70
- [ ] **S-kingpin** The King's Gambit (Fear No Evil) · 25
- [ ] **S-iron_man_leader** Iron Man (Registration) (Civil War) · 9
- [ ] **S-captain_marvel_leader** Captain Marvel (Registration) (Civil War) · 7
- [ ] **S-captain_america_leader** Captain America (Resistance) (Civil War) · 8
- [ ] **S-spider_woman_leader** Spider-Woman (Resistance) (Civil War) · 11
- [ ] **S-she_hulk_leader** She-Hulk (Registration) (Synthezoid Smackdown) · 6
- [ ] **S-vision_leader** Vision (Resistance) (Synthezoid Smackdown) · 23

## 5. Modular sets and everything else (0/36)

By the box they came in.

- [ ] **M-core** Core Set · 6
- [ ] **M-gob** The Green Goblin · 10
- [ ] **M-ron** Ronan Modular Set · 6
- [ ] **M-trors** The Rise of Red Skull · 11
- [ ] **M-toafk** The Once and Future Kang · 16
- [ ] **M-gmw** The Galaxy's Most Wanted · 35
- [ ] **M-mts** The Mad Titan's Shadow · 34
- [ ] **M-hood** The Hood · 34
- [ ] **M-sm** Sinister Motives · 62
- [ ] **M-nova** Nova · 4
- [ ] **M-ironheart** Ironheart · 4
- [ ] **M-spiderham** Spider-Ham · 2
- [ ] **M-spdr** SP//dr · 6
- [ ] **M-mut_gen** Mutant Genesis · 54
- [ ] **M-wolv** Wolverine · 4
- [ ] **M-storm** Storm · 6
- [ ] **M-gambit** Gambit · 5
- [ ] **M-rogue** Rogue · 7
- [ ] **M-mojo** Mojo Mania · 37
- [ ] **M-next_evol** NeXt Evolution · 41
- [ ] **M-deadpool** Deadpool · 10
- [ ] **M-aoa** Age of Apocalypse · 72
- [ ] **M-iceman** Iceman · 3
- [ ] **M-jubilee** Jubilee · 5
- [ ] **M-ncrawler** Nightcrawler · 4
- [ ] **M-magneto** Magneto · 3
- [ ] **M-aos** Agents of S.H.I.E.L.D. · 67
- [ ] **M-bp** Black Panther · 5
- [ ] **M-silk** Silk · 4
- [ ] **M-falcon** Falcon · 6
- [ ] **M-winter** Winter Soldier · 5
- [ ] **M-tt** Trickster Takeover · 8
- [ ] **M-cw** Civil War · 82
- [ ] **M-synthezoid** Synthezoid Smackdown · 23
- [ ] **M-hercules** Hercules · 1
- [ ] **M-fne** Fear No Evil · 136
