# Changelog

## [0.36.0](https://github.com/radekwojpl2/session-observer/compare/v0.35.0...v0.36.0) (2026-12-31)


### Features

* **compare:** a Changes tab with what git has of each session ([#375](https://github.com/radekwojpl2/session-observer/issues/375)) ([92d3c92](https://github.com/radekwojpl2/session-observer/commit/92d3c929ced1473c457c5ad14f267596da79635e)), refs [#314](https://github.com/radekwojpl2/session-observer/issues/314)
* **compare:** show how the context of each session grew ([#378](https://github.com/radekwojpl2/session-observer/issues/378)) ([1beb31e](https://github.com/radekwojpl2/session-observer/commit/1beb31e00ec130eb0547105cad79855f35ac1bc8)), refs [#377](https://github.com/radekwojpl2/session-observer/issues/377)
* **compare:** show the largest differences first ([#374](https://github.com/radekwojpl2/session-observer/issues/374)) ([8835a4a](https://github.com/radekwojpl2/session-observer/commit/8835a4a6d1595b313ec3caec40fc1ba7149f3559)), refs [#371](https://github.com/radekwojpl2/session-observer/issues/371)
* **compare:** show what each session left behind ([#373](https://github.com/radekwojpl2/session-observer/issues/373)) ([a5199b1](https://github.com/radekwojpl2/session-observer/commit/a5199b17be578ff886d326a78f7bc256db2d2247)), refs [#316](https://github.com/radekwojpl2/session-observer/issues/316)
* **compare:** show what fills the context of each session ([#372](https://github.com/radekwojpl2/session-observer/issues/372)) ([fb40553](https://github.com/radekwojpl2/session-observer/commit/fb40553a0eb1c4d438965196c55edb71d5b98bdf)), refs [#315](https://github.com/radekwojpl2/session-observer/issues/315)
* **limits:** a Limits view for all agents ([#394](https://github.com/radekwojpl2/session-observer/issues/394)) ([c8cc298](https://github.com/radekwojpl2/session-observer/commit/c8cc2984299d5ba1618f1a6d341e518851432c9d)), refs [#385](https://github.com/radekwojpl2/session-observer/issues/385)
* **limits:** keep the latest usage limits of each agent ([#391](https://github.com/radekwojpl2/session-observer/issues/391)) ([bf34a3e](https://github.com/radekwojpl2/session-observer/commit/bf34a3e71417dfa7dc8699a3be24a430d1e4bd21)), refs [#380](https://github.com/radekwojpl2/session-observer/issues/380)
* **limits:** Read now asks an agent for its limits, off by default ([#398](https://github.com/radekwojpl2/session-observer/issues/398)) ([56cdbcd](https://github.com/radekwojpl2/session-observer/commit/56cdbcd5b6b424d1fb92af7d09c7e5f7f4e7306a))
* **limits:** read the usage limits of Claude Code ([#392](https://github.com/radekwojpl2/session-observer/issues/392)) ([8cd0e06](https://github.com/radekwojpl2/session-observer/commit/8cd0e06061e728b5dd82128eb4cc65be8b75eed2)), refs [#381](https://github.com/radekwojpl2/session-observer/issues/381)
* **limits:** read the usage limits of Codex ([#393](https://github.com/radekwojpl2/session-observer/issues/393)) ([792c0dc](https://github.com/radekwojpl2/session-observer/commit/792c0dc9421912090439ce663d32c7687c80fc4c)), refs [#382](https://github.com/radekwojpl2/session-observer/issues/382)
* **limits:** read the usage limits of pi and omp ([#395](https://github.com/radekwojpl2/session-observer/issues/395)) ([ebc5f2a](https://github.com/radekwojpl2/session-observer/commit/ebc5f2ac9710f32e9f091e9b60acc207701c6809)), refs [#383](https://github.com/radekwojpl2/session-observer/issues/383)
* **limits:** show when OpenCode reached a usage limit ([#396](https://github.com/radekwojpl2/session-observer/issues/396)) ([746bd20](https://github.com/radekwojpl2/session-observer/commit/746bd20f3844f953642d18ad47d2f2635b546fba)), refs [#384](https://github.com/radekwojpl2/session-observer/issues/384)
* **limits:** warn on Home and in alerts when a limit is nearly used up ([#397](https://github.com/radekwojpl2/session-observer/issues/397)) ([874c951](https://github.com/radekwojpl2/session-observer/commit/874c95176b76135629e7e6bdb69bdcfe37a6ed3c))


### Bug Fixes

* **compare:** show correct numbers in Changes, How it grew, Differences and Left behind ([#389](https://github.com/radekwojpl2/session-observer/issues/389)) ([cbd9505](https://github.com/radekwojpl2/session-observer/commit/cbd9505ca1fe99784a68c273a9060d46fdf52b84)), refs [#388](https://github.com/radekwojpl2/session-observer/issues/388)
* **limits:** correct wrong or missing values of Claude Code, Codex and OpenCode ([#401](https://github.com/radekwojpl2/session-observer/issues/401)) ([06d9c57](https://github.com/radekwojpl2/session-observer/commit/06d9c57db2700ea0ccd1c789fde669039103ddd4))

## [0.35.0](https://github.com/radekwojpl2/session-observer/compare/v0.34.0...v0.35.0) (2026-12-28)


### Features

* **codex:** give the Codex plugin its website, privacy link, icon, logo and screenshots ([#330](https://github.com/radekwojpl2/session-observer/issues/330)) ([02f79b2](https://github.com/radekwojpl2/session-observer/commit/02f79b22129f63d306cf8e10a769a1de69a4bd88)), refs [#319](https://github.com/radekwojpl2/session-observer/issues/319)
* **compare:** marks for the longest and most expensive turn, and a way to the next failure ([#370](https://github.com/radekwojpl2/session-observer/issues/370)) ([60711fc](https://github.com/radekwojpl2/session-observer/commit/60711fc6d79a2557adf5890cd1ab5e5898bb2f06))
* **compare:** steps can be told apart, and a closed turn says what happened ([#369](https://github.com/radekwojpl2/session-observer/issues/369)) ([82c9d36](https://github.com/radekwojpl2/session-observer/commit/82c9d36af2bb5dc87a1404717ee33b6f3f5361f5))
* **compare:** the numbers come in groups, and file names can be read ([#367](https://github.com/radekwojpl2/session-observer/issues/367)) ([5d7a953](https://github.com/radekwojpl2/session-observer/commit/5d7a953b6d95523752db2d2e6fe62919cc1f663a))
* **dashboard:** a calmer design that starts with what needs you ([#363](https://github.com/radekwojpl2/session-observer/issues/363)) ([b087440](https://github.com/radekwojpl2/session-observer/commit/b08744062a7922b331bb585e929bad28f07b15e8))
* **left-behind:** a page for everything that agents left behind ([#323](https://github.com/radekwojpl2/session-observer/issues/323)) ([9ea9ece](https://github.com/radekwojpl2/session-observer/commit/9ea9eceb4de9890c0056d687730cc2c89e7c6f96))
* **links:** a session picked on Home opens in the linked tab beside it ([#301](https://github.com/radekwojpl2/session-observer/issues/301)) ([ccfb308](https://github.com/radekwojpl2/session-observer/commit/ccfb30857ad5c8055643ce1745b43a4dba6dcb60))
* **links:** open sessions and turns in a new tab, and link dashboard tabs side by side ([#300](https://github.com/radekwojpl2/session-observer/issues/300)) ([a9f1f93](https://github.com/radekwojpl2/session-observer/commit/a9f1f9336388b73bd01e9d11232274425cd236ba))
* **processes:** a badge on a session that left programs running ([#311](https://github.com/radekwojpl2/session-observer/issues/311)) ([768c36a](https://github.com/radekwojpl2/session-observer/commit/768c36adbc99c9d48f4e2f429ed90d03bc2ecf23))
* **processes:** show the programs a session runs now, and those it left running ([#310](https://github.com/radekwojpl2/session-observer/issues/310)) ([54884f0](https://github.com/radekwojpl2/session-observer/commit/54884f0df1722e2147d622987c989a0547a2ae3f))
* **storage:** show a session's scratchpad folder in a Left behind card ([#309](https://github.com/radekwojpl2/session-observer/issues/309)) ([8009b28](https://github.com/radekwojpl2/session-observer/commit/8009b28fc1ea0bebb05d01ab3ace23358fba122a))
* **storage:** show the global packages that agents left installed ([#321](https://github.com/radekwojpl2/session-observer/issues/321)) ([e226aad](https://github.com/radekwojpl2/session-observer/commit/e226aad6813b1214919ec9125c87769c5c4c9379))
* **storage:** show the worktrees and untracked files that sessions left behind ([#313](https://github.com/radekwojpl2/session-observer/issues/313)) ([1303345](https://github.com/radekwojpl2/session-observer/commit/1303345f64d2e57e78aaba436d7edbe8ecd86364))
* **updates:** a dot on the version number after an update ([#304](https://github.com/radekwojpl2/session-observer/issues/304)) ([ab14b07](https://github.com/radekwojpl2/session-observer/commit/ab14b0704d95971b1c72f9a22877f7a9fa4e41da))


### Bug Fixes

* **compare:** it works from the keyboard, and light text has enough contrast ([#368](https://github.com/radekwojpl2/session-observer/issues/368)) ([15fa31c](https://github.com/radekwojpl2/session-observer/commit/15fa31ca9dca8deed00f6df6d115b8b0aa59e978))
* **compare:** score only what can be compared, and say what state the data is in ([#364](https://github.com/radekwojpl2/session-observer/issues/364)) ([bb54009](https://github.com/radekwojpl2/session-observer/commit/bb540097bd13d4f784780ed2e7857ca44108b8bd))
* **focus:** show the agent's terminal in Herdr, not only its window ([#305](https://github.com/radekwojpl2/session-observer/issues/305)) ([96b137a](https://github.com/radekwojpl2/session-observer/commit/96b137a016c607a265e34e10cfb3cb3681b93bc2))


### Code Changes

* **types:** guards for browser storage, explanation lines and API answers ([#351](https://github.com/radekwojpl2/session-observer/issues/351)) ([53bafb8](https://github.com/radekwojpl2/session-observer/commit/53bafb8f91bb96e129e79b3db7c3cbb6734282ce))
* **types:** one list of API answers, for the server and the dashboard ([#350](https://github.com/radekwojpl2/session-observer/issues/350)) ([b14fff6](https://github.com/radekwojpl2/session-observer/commit/b14fff60d23139c60b93732d557d138bafcec141))
* **types:** page helpers in place of casts on elements ([#352](https://github.com/radekwojpl2/session-observer/issues/352)) ([8013d1e](https://github.com/radekwojpl2/session-observer/commit/8013d1e68dd408237932d2206c0508e880b81e1a))
* **types:** type scripts/ ([#339](https://github.com/radekwojpl2/session-observer/issues/339)) ([2198b9c](https://github.com/radekwojpl2/session-observer/commit/2198b9c71db5be469ada37c22865d3487d05a56b)), refs [#255](https://github.com/radekwojpl2/session-observer/issues/255)
* **types:** type server/lib/agents ([#338](https://github.com/radekwojpl2/session-observer/issues/338)) ([9a6917c](https://github.com/radekwojpl2/session-observer/commit/9a6917c9ae7d387662f2962ab4e451008c2d2c7b)), refs [#254](https://github.com/radekwojpl2/session-observer/issues/254)
* **types:** type server/lib/features ([#336](https://github.com/radekwojpl2/session-observer/issues/336)) ([27efdee](https://github.com/radekwojpl2/session-observer/commit/27efdee28815c28f39b0ae4c0dd33b0b7f931d57)), refs [#253](https://github.com/radekwojpl2/session-observer/issues/253)
* **types:** type the dashboard features ([#341](https://github.com/radekwojpl2/session-observer/issues/341)) ([2b4202d](https://github.com/radekwojpl2/session-observer/commit/2b4202d35e0900a4ba6a3d0ce9f0953a90b87135)), refs [#257](https://github.com/radekwojpl2/session-observer/issues/257)
* **types:** type-check the dashboard building blocks and app ([#340](https://github.com/radekwojpl2/session-observer/issues/340)) ([6ce8c6f](https://github.com/radekwojpl2/session-observer/commit/6ce8c6ff2b714d7bcfab3776f7c0a1021a9a5d76))

## [0.34.0](https://github.com/radekwojpl2/session-observer/compare/v0.33.0...v0.34.0) (2026-12-21)


### Features

* **changes:** preview binary files, before and after ([#291](https://github.com/radekwojpl2/session-observer/issues/291)) ([a27f76a](https://github.com/radekwojpl2/session-observer/commit/a27f76a5e8a061af6eafe88218380579ce6338dd))
* **changes:** show what a session changed, as diffs ([#288](https://github.com/radekwojpl2/session-observer/issues/288)) ([ce39dc1](https://github.com/radekwojpl2/session-observer/commit/ce39dc1a8a9cc5358e82aa70960877f8f1cb11ce))
* **dashboard:** restyle every view as the liquid-glass mockups ([#245](https://github.com/radekwojpl2/session-observer/issues/245)) ([4847fad](https://github.com/radekwojpl2/session-observer/commit/4847fad1e828e101dd626075cc93b5c26ae36c9a))
* **filters:** filter the sessions by project ([#292](https://github.com/radekwojpl2/session-observer/issues/292)) ([6aa8b17](https://github.com/radekwojpl2/session-observer/commit/6aa8b17eb848450e8edc971c7b489e0b07858044))
* **home:** group Running by project, with headings that collapse ([#281](https://github.com/radekwojpl2/session-observer/issues/281)) ([eb3c13d](https://github.com/radekwojpl2/session-observer/commit/eb3c13dba21998469b537aa85bc2265ea12ad96f))
* **home:** show how full the context is, turns, last event and failures on a tile ([#282](https://github.com/radekwojpl2/session-observer/issues/282)) ([5e494b1](https://github.com/radekwojpl2/session-observer/commit/5e494b127623e34b34eeaaf60e174267a44db618))
* **home:** show running agents as summary cards, while a model is on ([#283](https://github.com/radekwojpl2/session-observer/issues/283)) ([2e80050](https://github.com/radekwojpl2/session-observer/commit/2e80050558bcec14f218045df4db836d1e5666a4))
* **model:** explain an error, on demand ([#286](https://github.com/radekwojpl2/session-observer/issues/286)) ([e7c330c](https://github.com/radekwojpl2/session-observer/commit/e7c330c1978f4f88a16860b45cc859a0ab7a29ce))
* **model:** summaries of what each session does ([#260](https://github.com/radekwojpl2/session-observer/issues/260)) ([5784077](https://github.com/radekwojpl2/session-observer/commit/57840770a92a5743a4401f82c14bdd9b1400ed09))
* **model:** topics from a local model, with built-in tags, in a radar chart ([#261](https://github.com/radekwojpl2/session-observer/issues/261)) ([bb73542](https://github.com/radekwojpl2/session-observer/commit/bb7354238b458e500a49aa37b5a4b5dfb50ec24c))
* **sessions:** show the name the agent gives a session ([#251](https://github.com/radekwojpl2/session-observer/issues/251)) ([7f228fc](https://github.com/radekwojpl2/session-observer/commit/7f228fc4f3a983442556400ece34ce4003ceb283))


### Bug Fixes

* **changes:** name the branch of Not committed at its newest commit ([#295](https://github.com/radekwojpl2/session-observer/issues/295)) ([3b48e42](https://github.com/radekwojpl2/session-observer/commit/3b48e42f5a3df463f2abbaaf4bb82b71ee49da8c))
* **home:** count running agents once, and call a quiet open agent idle ([#280](https://github.com/radekwojpl2/session-observer/issues/280)) ([6b1ed78](https://github.com/radekwojpl2/session-observer/commit/6b1ed785bae3a61bd03126dcfe716f40609c8846))
* **home:** keep what did not change on a redraw, so Focus does not flicker ([#279](https://github.com/radekwojpl2/session-observer/issues/279)) ([413601f](https://github.com/radekwojpl2/session-observer/commit/413601fc12880eb3abed49bd69eb7c0009d323d8))

## [0.33.0](https://github.com/radekwojpl2/session-observer/compare/v0.32.0...v0.33.0) (2026-12-14)


### Features

* **git:** show the commits and PRs of a session ([#230](https://github.com/radekwojpl2/session-observer/issues/230)) ([c0c8149](https://github.com/radekwojpl2/session-observer/commit/c0c814933089120a63a7df68ed0b517b1998a15e))
* **views:** show or hide views from Settings ([#222](https://github.com/radekwojpl2/session-observer/issues/222)) ([c9c1c19](https://github.com/radekwojpl2/session-observer/commit/c9c1c198d543efb613afe999b163b9034dc587c4))
* **views:** show or hide views from Settings ([#233](https://github.com/radekwojpl2/session-observer/issues/233)) ([b52ebca](https://github.com/radekwojpl2/session-observer/commit/b52ebca550208ab9800aa6327895ae98ca27e853))


### Reverts

* show or hide views from Settings ([#222](https://github.com/radekwojpl2/session-observer/issues/222)) ([#224](https://github.com/radekwojpl2/session-observer/issues/224)) ([25d58b3](https://github.com/radekwojpl2/session-observer/commit/25d58b37bdc1f521721e35405aa885249ebf0b94))

## [0.32.0](https://github.com/radekwojpl2/session-observer/compare/v0.31.1...v0.32.0) (2026-12-10)


### Features

* Focus an agent's window, and see each running agent's window on Home ([#208](https://github.com/radekwojpl2/session-observer/issues/208)) ([23dc177](https://github.com/radekwojpl2/session-observer/commit/23dc17797a1e2b7944a2a93a8792b8b489b0b887))

## [0.31.1](https://github.com/radekwojpl2/session-observer/compare/v0.31.0...v0.31.1) (2026-12-09)


### Code Changes

* group the tests into folders ([#202](https://github.com/radekwojpl2/session-observer/issues/202)) ([39476f0](https://github.com/radekwojpl2/session-observer/commit/39476f00f2676bf949b46a789a518faf162141f5))

## [0.31.0](https://github.com/radekwojpl2/session-observer/compare/v0.30.0...v0.31.0) (2026-12-09)


### Features

* dev channel with prerelease builds of the PRs labeled dev ([#199](https://github.com/radekwojpl2/session-observer/issues/199)) ([63107d1](https://github.com/radekwojpl2/session-observer/commit/63107d179ab5095a213a780d1230697ff1cff76d))


### Bug Fixes

* start the dev build without pull_request_target ([#201](https://github.com/radekwojpl2/session-observer/issues/201)) ([6f4ce90](https://github.com/radekwojpl2/session-observer/commit/6f4ce9048b040ae80d8e9742805ed8033c958ab0)), closes [#198](https://github.com/radekwojpl2/session-observer/issues/198)

## [0.30.0](https://github.com/radekwojpl2/session-observer/compare/v0.29.1...v0.30.0) (2026-12-09)


### Features

* add a Usage view of cost and tokens over time ([#185](https://github.com/radekwojpl2/session-observer/issues/185)) ([3a1de52](https://github.com/radekwojpl2/session-observer/commit/3a1de5286171221fcb1b164dedd6dcd18e4cd921))
* add Storage, OBSERVER_KEEP_DAYS and deleting the days before a date ([#186](https://github.com/radekwojpl2/session-observer/issues/186)) ([273bc4d](https://github.com/radekwojpl2/session-observer/commit/273bc4d876fef778080a343b0f7d49e3828ec417))

## [0.29.1](https://github.com/radekwojpl2/session-observer/compare/v0.29.0...v0.29.1) (2026-12-07)


### Code Changes

* split server features into endpoints, services and repositories ([#182](https://github.com/radekwojpl2/session-observer/issues/182)) ([5d349f7](https://github.com/radekwojpl2/session-observer/commit/5d349f7eddb38127bad4b8ddd3b7162b3192a159))

## [0.29.0](https://github.com/radekwojpl2/session-observer/compare/v0.28.0...v0.29.0) (2026-12-06)


### Features

* add preference profiles to the Analyze prompts ([#178](https://github.com/radekwojpl2/session-observer/issues/178)) ([278dd77](https://github.com/radekwojpl2/session-observer/commit/278dd778737a27dd2d7282f370a38a8d58e3e073))


### Code Changes

* shorten the Analyze prompts ([#179](https://github.com/radekwojpl2/session-observer/issues/179)) ([0648616](https://github.com/radekwojpl2/session-observer/commit/064861648c2b5b66c31a37fdf9e8dd12e3bd9ff7))

## [0.28.0](https://github.com/radekwojpl2/session-observer/compare/v0.27.0...v0.28.0) (2026-12-05)


### Features

* analyze prompts look for checks, pointers and dead instructions ([#176](https://github.com/radekwojpl2/session-observer/issues/176)) ([70c38a8](https://github.com/radekwojpl2/session-observer/commit/70c38a8424676d19dec199c6c4872a3eb7f6e34b))

## [0.27.0](https://github.com/radekwojpl2/session-observer/compare/v0.26.0...v0.27.0) (2026-12-04)


### Features

* install and update Session Observer for every agent with npx ([#172](https://github.com/radekwojpl2/session-observer/issues/172)) ([ced3000](https://github.com/radekwojpl2/session-observer/commit/ced30007c7a0fddb3adc8f3371b26f3ae0eb5010))

## [0.26.0](https://github.com/radekwojpl2/session-observer/compare/v0.25.1...v0.26.0) (2026-12-04)


### Features

* show compactions in Route, Chat, Context and Compare ([#153](https://github.com/radekwojpl2/session-observer/issues/153)) ([f5d188d](https://github.com/radekwojpl2/session-observer/commit/f5d188d1b90ebfc496545ab2e4a55484703fa4a6))

## [0.25.1](https://github.com/radekwojpl2/session-observer/compare/v0.25.0...v0.25.1) (2026-12-04)


### Bug Fixes

* a call refused in a headless run no longer stays under "Needs you" ([#165](https://github.com/radekwojpl2/session-observer/issues/165)) ([d1b2b47](https://github.com/radekwojpl2/session-observer/commit/d1b2b4795b95b15dbb1f127b4023935ca3b99f9f))

## [0.25.0](https://github.com/radekwojpl2/session-observer/compare/v0.24.0...v0.25.0) (2026-12-04)


### Features

* **analyze:** export a session for an agent to analyse, and show the report it sends back ([#162](https://github.com/radekwojpl2/session-observer/issues/162)) ([0fe6fc3](https://github.com/radekwojpl2/session-observer/commit/0fe6fc38a92cb05d48987d1d03df5e9d6f9e84e2))

## [0.24.0](https://github.com/radekwojpl2/session-observer/compare/v0.23.1...v0.24.0) (2026-12-02)


### Features

* **compare:** clear A, B and C in one go; centered letters; list buttons clear of the agent badge ([#155](https://github.com/radekwojpl2/session-observer/issues/155)) ([9432df1](https://github.com/radekwojpl2/session-observer/commit/9432df1d30e7759f5dc1704864bd092d7048fd45))

## [0.23.1](https://github.com/radekwojpl2/session-observer/compare/v0.23.0...v0.23.1) (2026-12-02)


### Bug Fixes

* restart.js stops only the dashboard on its port ([#146](https://github.com/radekwojpl2/session-observer/issues/146)) ([872dbf2](https://github.com/radekwojpl2/session-observer/commit/872dbf2bdacbe9e4313c1a8dcc238325a2639413)), closes [#41](https://github.com/radekwojpl2/session-observer/issues/41)
* stop reading the former events.jsonl while the server runs ([#145](https://github.com/radekwojpl2/session-observer/issues/145)) ([98e085c](https://github.com/radekwojpl2/session-observer/commit/98e085c8cb0e44f6877f4980cbd1363331fbe3e0))

## [0.23.0](https://github.com/radekwojpl2/session-observer/compare/v0.22.0...v0.23.0) (2026-12-01)


### Features

* show pi and omp sessions ([#78](https://github.com/radekwojpl2/session-observer/issues/78)) ([b301151](https://github.com/radekwojpl2/session-observer/commit/b3011510b12c3bb92ebeed4299e4b9cb6d48e1fe))

## [0.22.0](https://github.com/radekwojpl2/session-observer/compare/v0.21.0...v0.22.0) (2026-11-29)


### Features

* show the thinking level and the model as badges for Claude Code, Codex and OpenCode ([#140](https://github.com/radekwojpl2/session-observer/issues/140)) ([17ed8f2](https://github.com/radekwojpl2/session-observer/commit/17ed8f26fd4ca5ee408efb67f3797afc3f3404e5))

## [0.21.0](https://github.com/radekwojpl2/session-observer/compare/v0.20.0...v0.21.0) (2026-11-29)


### Features

* compare up to three sessions side by side ([#129](https://github.com/radekwojpl2/session-observer/issues/129)) ([8b9d0b3](https://github.com/radekwojpl2/session-observer/commit/8b9d0b3598ad131cdbf886990c74f283c9f90eac))
* **compare:** setup, more numbers with n/a, step details, files shared or unique, secrets hidden ([#134](https://github.com/radekwojpl2/session-observer/issues/134)) ([f92e111](https://github.com/radekwojpl2/session-observer/commit/f92e111c8fd3ea656fdadb58eaeecabe3304fa28))
* more keyboard shortcuts, a resizable sessions list, and the views in the header ([#133](https://github.com/radekwojpl2/session-observer/issues/133)) ([7e863a1](https://github.com/radekwojpl2/session-observer/commit/7e863a11b76328b8e0baa2b976d9e4e5df816036))

## [0.20.0](https://github.com/radekwojpl2/session-observer/compare/v0.19.0...v0.20.0) (2026-11-27)


### Features

* OpenCode's Context view, from its own database ([#123](https://github.com/radekwojpl2/session-observer/issues/123)) ([b00fe5d](https://github.com/radekwojpl2/session-observer/commit/b00fe5dc2bd135b4d39b6e14b090a6f77a7d9783))
* scaffold and guide for adding an agent ([#121](https://github.com/radekwojpl2/session-observer/issues/121)) ([57861ce](https://github.com/radekwojpl2/session-observer/commit/57861ceb8b00b31669393ee1ed9e3b7012b24724))
* show OpenCode sessions ([#119](https://github.com/radekwojpl2/session-observer/issues/119)) ([fa01512](https://github.com/radekwojpl2/session-observer/commit/fa01512b6ce26fd07ad278838c0499ac015196f6))


### Code Changes

* an agents feature with a registry ([#112](https://github.com/radekwojpl2/session-observer/issues/112)) ([29de56f](https://github.com/radekwojpl2/session-observer/commit/29de56fae76406cc455ab408d4180d204dc6ad55))
* Claude Code as an agent folder ([#118](https://github.com/radekwojpl2/session-observer/issues/118)) ([65437d1](https://github.com/radekwojpl2/session-observer/commit/65437d171bb8f46f2162d0e6f545edfc22a40307))
* Codex as an agent folder ([#116](https://github.com/radekwojpl2/session-observer/issues/116)) ([56cceb8](https://github.com/radekwojpl2/session-observer/commit/56cceb801e4feda80e9fab077ac909471e0ca8a3))
* write every event through one recorder ([#109](https://github.com/radekwojpl2/session-observer/issues/109)) ([d9337e1](https://github.com/radekwojpl2/session-observer/commit/d9337e1341489f5a11dbd07d89a6f7faf277aeba))

## [0.19.0](https://github.com/radekwojpl2/session-observer/compare/v0.18.1...v0.19.0) (2026-11-26)


### Features

* alert when a session's context crosses 50/75/90% ([#91](https://github.com/radekwojpl2/session-observer/issues/91)) ([9748345](https://github.com/radekwojpl2/session-observer/commit/97483453f00215af383c550552d8f749ec6297ad))

## [0.18.1](https://github.com/radekwojpl2/session-observer/compare/v0.18.0...v0.18.1) (2026-11-26)


### Code Changes

* fix Qodana baseline findings ([#99](https://github.com/radekwojpl2/session-observer/issues/99)) ([d8a06b1](https://github.com/radekwojpl2/session-observer/commit/d8a06b144dd760430ed452186aeaf6410ac29684))

## [0.18.0](https://github.com/radekwojpl2/session-observer/compare/v0.17.0...v0.18.0) (2026-11-26)


### Features

* sticky top bar with a GitHub icon on the landing page ([#95](https://github.com/radekwojpl2/session-observer/issues/95)) ([fa8cec8](https://github.com/radekwojpl2/session-observer/commit/fa8cec844c5f8f2e06ef85367ae17cd0ed10a387))

## [0.17.0](https://github.com/radekwojpl2/session-observer/compare/v0.16.0...v0.17.0) (2026-11-26)


### Features

* resize, hide or widen the Details panel ([#93](https://github.com/radekwojpl2/session-observer/issues/93)) ([994619b](https://github.com/radekwojpl2/session-observer/commit/994619b47ea3eb9bf1c2e4caa951d258c5a56828))

## [0.16.0](https://github.com/radekwojpl2/session-observer/compare/v0.15.0...v0.16.0) (2026-11-26)


### Features

* add public landing page ([#86](https://github.com/radekwojpl2/session-observer/issues/86)) ([aba201f](https://github.com/radekwojpl2/session-observer/commit/aba201fa3842a1ed3e44daecc96faa2127daaa1c))

## [0.15.0](https://github.com/radekwojpl2/session-observer/compare/v0.14.2...v0.15.0) (2026-11-26)


### Features

* pin sessions from the sidebar and Home ([#85](https://github.com/radekwojpl2/session-observer/issues/85)) ([9a86a92](https://github.com/radekwojpl2/session-observer/commit/9a86a92702cd9d50b964d45e8ace526db3a0d15e))


### Bug Fixes

* use Claude Code’s reported context window ([#83](https://github.com/radekwojpl2/session-observer/issues/83)) ([3682479](https://github.com/radekwojpl2/session-observer/commit/3682479377840d9ea215493593ba89cbfaca5487))

## [0.14.2](https://github.com/radekwojpl2/session-observer/compare/v0.14.1...v0.14.2) (2026-11-26)


### Bug Fixes

* preserve route branches across repeated subagent starts ([fe4508d](https://github.com/radekwojpl2/session-observer/commit/fe4508d314fc66b398deedc129f57e0599c5204e))
* preserve route branches across repeated subagent starts ([72266ef](https://github.com/radekwojpl2/session-observer/commit/72266efabdf7e1919fef4dde3a0f52b0e7c58101))

## [0.14.1](https://github.com/radekwojpl2/session-observer/compare/v0.14.0...v0.14.1) (2026-11-25)


### Bug Fixes

* resolve CodeQL alerts ([2fa8ef8](https://github.com/radekwojpl2/session-observer/commit/2fa8ef89e72e14ccbe9e4eeb5bf57ede44a8f5cc))
* resolve CodeQL alerts ([8e7fe7f](https://github.com/radekwojpl2/session-observer/commit/8e7fe7f5e7e300e077dc9678dfdf1cea869e357c))

## [0.14.0](https://github.com/radekwojpl2/session-observer/compare/v0.13.0...v0.14.0) (2026-11-25)


### Features

* stable session order: newest started by default, or by name or project ([2314a74](https://github.com/radekwojpl2/session-observer/commit/2314a742b7d5ee14868a2557979deae533b40346))
* stable session order: newest started by default, or by name or project ([a9061fd](https://github.com/radekwojpl2/session-observer/commit/a9061fd60da348e8808bb79393ca6ba06e5d7d70))

## [0.13.0](https://github.com/radekwojpl2/session-observer/compare/v0.12.0...v0.13.0) (2026-11-24)


### Features

* GitHub links in the header: repo button, release notes on the version, Report an issue ([6b16986](https://github.com/radekwojpl2/session-observer/commit/6b16986c7089d1123a5ceedf844e91241f131e85))
* GitHub links in the header: repo button, release notes on the version, Report an issue ([2ba1ccc](https://github.com/radekwojpl2/session-observer/commit/2ba1ccc766d4c953ab026a166634bb1947667944))

## [0.12.0](https://github.com/radekwojpl2/session-observer/compare/v0.11.1...v0.12.0) (2026-11-24)


### Features

* a Filters menu for tool group, agent and only problems ([9d27a25](https://github.com/radekwojpl2/session-observer/commit/9d27a251b24b49d0b16c109b786a77c1fcaa3550))
* Claude Code and Codex keys in the shortcuts dialog ([a9f5f26](https://github.com/radekwojpl2/session-observer/commit/a9f5f267a9470aed6fbe1e19458d1de706ab7a3b))
* desktop notifications when a session needs you ([a4a109a](https://github.com/radekwojpl2/session-observer/commit/a4a109ac7751cb958dfc89deba8cfd86106b96c5))
* desktop notifications, keyboard shortcuts and a tidier dashboard ([119a69c](https://github.com/radekwojpl2/session-observer/commit/119a69c951522e03074ce5a4de0d358b394cdd7f))
* drop the Codex tab from the keyboard shortcuts ([49c458d](https://github.com/radekwojpl2/session-observer/commit/49c458d2c293d451888d3c82312f1071d4190336))
* keyboard navigation and a shortcuts dialog ([29b444f](https://github.com/radekwojpl2/session-observer/commit/29b444f0f8d7c73579319397ca10eecd2460f428))
* one Settings menu for theme, notifications, language and Clear log ([d92dc58](https://github.com/radekwojpl2/session-observer/commit/d92dc58380b9c7451706b92cb8b843c1f56bbb5d))
* remove Replay ([dd689e8](https://github.com/radekwojpl2/session-observer/commit/dd689e8ec75ab64e165f99b2dbfa772def5c5119))
* show the app icon in desktop notifications ([93d92da](https://github.com/radekwojpl2/session-observer/commit/93d92da9b2d5632bd12978d71489a620f2aaf9fc))
* switch sessions from the keyboard ([42b171c](https://github.com/radekwojpl2/session-observer/commit/42b171c8f7354c7aed56c89fb18309603b2e84d4))
* tidy the dashboard header, session list and filters ([ff2f68b](https://github.com/radekwojpl2/session-observer/commit/ff2f68bde4d02544554e2cd3841b9750af188822))


### Bug Fixes

* line the Colour key up with the other Details sections ([02ec253](https://github.com/radekwojpl2/session-observer/commit/02ec2536ae4eb5350ce96e30a80c8863b1d4d0e8))

## [0.11.1](https://github.com/radekwojpl2/session-observer/compare/v0.11.0...v0.11.1) (2026-11-22)


### Bug Fixes

* keep scroll, clicks, open boxes and Route hover and selection steady ([9b8b2ed](https://github.com/radekwojpl2/session-observer/commit/9b8b2ed5d40778205af8c8adfba7d978c51e186a))

## [0.11.0](https://github.com/radekwojpl2/session-observer/compare/v0.10.0...v0.11.0) (2026-11-22)


### Features

* link agent sessions started by other agent sessions ([4e8b201](https://github.com/radekwojpl2/session-observer/commit/4e8b201f01894651ac07f05f3dc96b4bccee1b81))
* link agent sessions started by other agent sessions ([65fed31](https://github.com/radekwojpl2/session-observer/commit/65fed3123493271cf6cc8ccadca8b2664b066827))


### Bug Fixes

* a refused or interrupted call no longer takes a started session's link ([1ba41b4](https://github.com/radekwojpl2/session-observer/commit/1ba41b47eeb67b756706e2fc9890598182c62bfa))
* link started sessions to the right call, and keep them all visible on Home ([b54ef4c](https://github.com/radekwojpl2/session-observer/commit/b54ef4cd3339f33d4e66409f7d3fd273f1bcf170))

## [0.10.0](https://github.com/radekwojpl2/session-observer/compare/v0.9.0...v0.10.0) (2026-11-22)


### Features

* store events in day folders per session ([c4fd3b0](https://github.com/radekwojpl2/session-observer/commit/c4fd3b0e73828cc13daf4d53d0573426d720614f))


### Bug Fixes

* day-folder storage bugs found in review ([896480a](https://github.com/radekwojpl2/session-observer/commit/896480a585d64a5920f8b3280f36d0fc7fa9b19a))
* load older days without sending each event to every page ([137314f](https://github.com/radekwojpl2/session-observer/commit/137314f7937892673bd25ae01a9b2f417965be91))
* restart.js finds the server without lsof ([136f749](https://github.com/radekwojpl2/session-observer/commit/136f749ba1881f722bb449fa306e0565971232db))


### Code Changes

* drop the hook's unused fs import ([2ddfa86](https://github.com/radekwojpl2/session-observer/commit/2ddfa86cbce60e7f81d8e248981c28fc8e5f2287))
* stop importing session files from unreleased builds ([6c7694f](https://github.com/radekwojpl2/session-observer/commit/6c7694f16323d52626cfce7081d6a039f5c92700))


### Reverts

* leave restart.js as it is on main ([cae1f43](https://github.com/radekwojpl2/session-observer/commit/cae1f4375522096cfae458b0798fc61047a5b878))

## [0.9.0](https://github.com/radekwojpl2/session-observer/compare/v0.8.0...v0.9.0) (2026-11-22)


### Features

* Codex sessions on the same dashboard ([0bd1120](https://github.com/radekwojpl2/session-observer/commit/0bd1120ac92fc05a8b145e556c2ce11eaff07f2c))


### Bug Fixes

* a subagent whose call returns while it runs is a background one ([02abb45](https://github.com/radekwojpl2/session-observer/commit/02abb45a0ad85acdaa294376daea637c89ced496))
* Codex context window, sidechain interrupts and subagent matching ([7cb978b](https://github.com/radekwojpl2/session-observer/commit/7cb978bcbfc21a79a17885bb489e8697970a0ebc))
* Home's needs-you, past sessions and Back ([0c94b69](https://github.com/radekwojpl2/session-observer/commit/0c94b69546c1b6ed9e0c4473c79eca346e2487e3))
* keep Needs you and subagent state right ([e1a5f2e](https://github.com/radekwojpl2/session-observer/commit/e1a5f2ee9c9ea943f0dfc20b3af8ba31f8bcf61b))
* read the transcript before matching a SubagentStart ([4f7b5b6](https://github.com/radekwojpl2/session-observer/commit/4f7b5b6c734d561c656c7a39df731079824e3d0b))
* skip a subagent call the transcript already showed refused ([647b6e2](https://github.com/radekwojpl2/session-observer/commit/647b6e2a143112f59ddd7472d4c7304bd8a80557))
* tie a Codex permission to its call ([c46731a](https://github.com/radekwojpl2/session-observer/commit/c46731a1e4ef720e02b13bd501ab95456e332c4a))


### Code Changes

* remove the GitHub link from Home ([f43ff94](https://github.com/radekwojpl2/session-observer/commit/f43ff9444ad19805c7201acfd077c71c22488d1d))

## [0.8.0](https://github.com/radekwojpl2/session-observer/compare/v0.7.1...v0.8.0) (2026-11-21)


### Features

* update skill that updates the plugin and restarts the dashboard ([dbe24d4](https://github.com/radekwojpl2/session-observer/commit/dbe24d44b5117ac6509730752232ddc8b4771068))
* update skill that updates the plugin and restarts the dashboard ([27c1ad8](https://github.com/radekwojpl2/session-observer/commit/27c1ad8c45f5623430acf7adc3774dfd5d02a5e6))

## [0.7.1](https://github.com/radekwojpl2/session-observer/compare/v0.7.0...v0.7.1) (2026-11-20)


### Code Changes

* readable names, smaller files and functions ([65317a8](https://github.com/radekwojpl2/session-observer/commit/65317a8fa5217e8940744b4eb6540244b36ada5b))

## [0.7.0](https://github.com/radekwojpl2/session-observer/compare/v0.6.1...v0.7.0) (2026-11-20)


### Features

* dashboard in ten languages ([7f6346d](https://github.com/radekwojpl2/session-observer/commit/7f6346df95019564dcf9d3e3f5f37f89b53a676d))
* dashboard in ten languages ([f9f0456](https://github.com/radekwojpl2/session-observer/commit/f9f04567d356aa4aa8511b794c3c21da1b89654f))


### Bug Fixes

* **i18n:** correct grammar and keep text about the user gender-neutral ([b2cea2f](https://github.com/radekwojpl2/session-observer/commit/b2cea2fa87037f632d3eaf7cadfb741a082b5f0f))

## [0.6.1](https://github.com/radekwojpl2/session-observer/compare/v0.6.0...v0.6.1) (2026-11-19)


### Bug Fixes

* harden the local server against DNS rebinding and cross-site requests ([f47a855](https://github.com/radekwojpl2/session-observer/commit/f47a855cd126925ed1d84158264dd0202f9d7fb8))
* harden the local server against DNS rebinding and cross-site requests ([529c683](https://github.com/radekwojpl2/session-observer/commit/529c683100c51e3ce07351543917847abe44903d))
* refuse other machines unless OBSERVER_TOKEN is set ([52254ef](https://github.com/radekwojpl2/session-observer/commit/52254ef2cde1e722a26c4e834455c165b5aca87d))

## [0.6.0](https://github.com/radekwojpl2/session-observer/compare/v0.5.0...v0.6.0) (2026-11-18)


### Features

* eye icon and screenshot cover instead of the grid ([72b2c35](https://github.com/radekwojpl2/session-observer/commit/72b2c35a1108467759c2989dfba7ffa402142840))
* eye icon, screenshot cover and server version in the dashboard header ([8a0954d](https://github.com/radekwojpl2/session-observer/commit/8a0954dad0827c24e59f62376cdc590aab168ee3))
* grid icon and server version in the dashboard header ([59cffe1](https://github.com/radekwojpl2/session-observer/commit/59cffe1cd38c709f87555445a95c5dbb08337f73))

## [0.5.0](https://github.com/radekwojpl2/session-observer/compare/v0.4.1...v0.5.0) (2026-11-17)


### Features

* Context view, one session's whole context on one page ([5481a17](https://github.com/radekwojpl2/session-observer/commit/5481a174ec01326c5dc2858606eee0bb1a425f99))

## [0.4.1](https://github.com/radekwojpl2/session-observer/compare/v0.4.0...v0.4.1) (2026-11-17)


### Code Changes

* split the dashboard into a stylesheet and twelve scripts ([762174c](https://github.com/radekwojpl2/session-observer/commit/762174c096179c668172769efd31aa94c34e3eb7))

## [0.4.0](https://github.com/radekwojpl2/session-observer/compare/v0.3.0...v0.4.0) (2026-11-17)


### Features

* language and tool badges on tool calls ([54e5fb0](https://github.com/radekwojpl2/session-observer/commit/54e5fb021f1ae128fc11c04bbbe1cb55ad3c3cb7))
* language and tool badges on tool calls ([54e5fb0](https://github.com/radekwojpl2/session-observer/commit/54e5fb021f1ae128fc11c04bbbe1cb55ad3c3cb7))

## [0.3.0](https://github.com/radekwojpl2/session-observer/compare/v0.2.0...v0.3.0) (2026-11-17)


### Features

* **route:** collapsible turns, newest on top, per-turn context badge ([a6ddcc2](https://github.com/radekwojpl2/session-observer/commit/a6ddcc2ad3562e9662258bc62ce0cc8678d93945))
* **route:** collapsible turns, newest on top, per-turn context badge ([a6ddcc2](https://github.com/radekwojpl2/session-observer/commit/a6ddcc2ad3562e9662258bc62ce0cc8678d93945))
