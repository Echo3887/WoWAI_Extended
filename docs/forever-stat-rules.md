# Forever stat rules

Reference: https://wowforeverclasses.com/articles/stats-explained-wow-forever (updated 2026-11-21; unofficial guide citing Blizzard).

- Generic hit and crit apply to melee, ranged and spells. Deduplicate aliases; differing values and explicit restrictions require review.
- Expertise reduces dodge and parry.
- Healing-only bonuses also grant one third as bonus spell damage; do not apply this again to combined damage/healing effects or already normalized totals.
- Spell power coefficients depend on spell and rank. Wands do not benefit from spell power. Many periodic effects can crit; verify each spell.
- Beta observations, not confirmed live caps: same-level melee/ranged 5%, spells 4%; +3 targets melee/ranged 8%, spells 17%. Residual spell miss chance unresolved. Do not hardcode these as verified caps.
- Preserve source provenance and distinguish live API totals from reference gear sums.
