# Merging upstream

How changes of the desktop game (`reyandme/kam_remake`, branch `master`) come into the web port (work package P8.5). Written down while the first merge was made; what that one showed is at the end.

Rules that hold for every merge:

- Nothing is sent to upstream: no push, no pull request, no question. The port carries its differences itself.
- The merge is made on a branch of its own. `Initial-Work` stays what players have, and takes the repairs, which are merged into that branch as they come.
- One commit of upstream is the goal, named before the work begins. What upstream adds meanwhile is for the next time.
- **The recorded games come out the same to the last bit, or each difference is explained** by a change upstream made to how the game calculates. A difference nobody can explain stops the merge.
- No history is rewritten and nothing is force-pushed.

## 1. Look before merging

```
git fetch upstream
git merge-base Initial-Work <goal>                      # <base>
git log --oneline <base>..<goal>
git diff --stat <base> <goal>
```

Sort the changed files by what they can do to the port:

| Upstream changed | What it means |
|---|---|
| `src/hands`, `src/units`, `src/houses`, `src/terrain`, `src/ai`, `src/navmesh`, `src/scripting`, `src/mission` | The game may calculate differently. Read every line. Recorded games may then differ, and saves of before may not go on |
| What a class saves (`Save`, `Load`, `SaveStream`) | Saves of before cannot be opened. Then `GAME_REVISION_NUM` has to change, and players have to be told |
| `KM_Revision.inc` | See step 3 |
| `KM_NetProtocolRevision.inc`, `src/net` | Game server and site have to go live together |
| Map scripts, maps, campaigns | Not taken without the owner |
| `data/` | It is part of the site: the packs change |
| `Utils`, `Installer`, `Docs/Readme`, `bat` | Not part of the port |

A unit that was split, joined or tidied is compared routine by routine, whatever file they are in now:

```
tools/compare-units.pl <old unit> -- <new unit> <new unit>
```

It names every routine that is gone, new or changed. If only names and blanks are left, the split is safe to take whole.

## 2. Measure the game as it is

Before anything is merged, from the commit players have:

```
tools/merge-checks.sh build <before>                    # all programs
DATA=<game data> tools/merge-checks.sh run <before>     # fixtures, replays, script calls, scripts, scenes, corpus
```

And in the browser, with the site players have as `SITE`:

- `tools/web.sh t7 same`: games of the site's own program, with saves on the way. Their folders go into `RECORDINGS` for the step `replays`.
- `tools/web.sh t7 multi <out> play,keep`: a game of two, whose saves are kept.

Run the same twice on one program first if a check is new. A check that differs from itself proves nothing.

## 3. Merge

In a working folder of its own, so that `Initial-Work` stays usable:

```
git branch upstream-merge Initial-Work
git worktree add <dir> upstream-merge
cd <dir> && git submodule update --init src/ext/pascalscript_submodule
git -c merge.conflictstyle=diff3 merge --no-commit --no-ff <goal>
```

1. **Conflicts.** `diff3` shows the base between the two sides, which tells whose change it is. Where upstream moved code of ours that has changed, take upstream's file whole and put our change into the new place; compare it with the old one afterwards (`git diff <base> Initial-Work -- <old file>`).
2. **Where nothing conflicts and something is wrong all the same.** Units of our own that use what upstream moved or renamed (`src/web`, `Utils/HeadlessSim`, the `.inc` files in `src/gui`) are not part of any conflict. The compiler finds them.
3. **The revision.** Git takes upstream's `KM_Revision.inc` without asking. The game opens only saves of its own number, so it goes back to ours unless what is saved has changed.
4. **Inline variables.** `tools/lint-inline-vars.sh` lists them; each becomes a declaration at the head of its routine. Mind two things. One declared inside a loop is a new variable in every round, which only matters for managed types (strings, arrays) that are not set at once. And the type has to be the one Delphi infers.
5. **Submodules.** `src/ext/pascalscript_submodule` carries our patches (`src/web/patches/pascalscript`). If upstream moved it, the build says which patch no longer fits. The submodules under `Utils` are not used.

Commit the merge only when all six programs build.

## 4. Measure again, and compare

```
tools/merge-checks.sh build <after>
DATA=<game data> tools/merge-checks.sh run <after>
tools/merge-checks.sh compare <before> <after>
```

The last one compares every check line (tick, random numbers, checksum of the save), the state as text, every message of a script and every scene's picture, and has to say "the same to the last bit".

Then the site, from the commit (`tools/release.sh make`, `site`), and in the browser:

| Check | What it shows |
|---|---|
| `WITH=<dir with the site before as site-before> tools/web.sh t7 kept` | Saves of the version before (a map, campaigns, a campaign's progress) are opened and play on to the same game |
| `WITH=<dir with saves/Anna and saves/Bert> tools/web.sh t7 multi <out> play,saved` | So does a game with others |
| `t7 multi play,drop`, `t7 fingers`, `t7 transfer`, `t7 again`, `t7 maped`, `t7 offline` | Playing with others, on a phone, taking games along, the next visit, the editor, without a connection |
| `t7 bench`, both sites in turns | The new program is not slower |

## 5. Into what players have

`Initial-Work` is merged into the branch once more, step 4 is repeated if that brought anything of the game's own, and then `Initial-Work` takes the branch. It goes live as every version does (P8.4).
