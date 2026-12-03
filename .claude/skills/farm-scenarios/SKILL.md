---
name: farm-scenarios
description: After making or proposing any change to FarmHand's app (a form, a button, a calculation, a screen), check every other kind of farming the app covers for the same gap. Use whenever the owner asks for a change, reports something missing or confusing, or makes a suggestion, before reporting the change as done.
---

# Check the change against the rest of the farm

The owner asked for this: a fix made for one corner of the farm (an oil
change on the tractor) is usually wanted somewhere else too (fertilizer on
a planting, grain and hay at one feeding). When you make or propose a
change, go through the scenarios below and say which others could use the
same change, or a version of it.

## How

1. Finish (or plan) the change asked for.
2. Ask, for each scenario below: does it have the same gap? Would it
   need the change as it is, or a tweak (different wording, a different
   unit, a different picker list)? Check the code, not memory: open the
   form or query and look.
3. In the reply, after reporting the change itself, add a short list:
   which scenarios could use it, what it would look like there, and why
   it would help. Most important first. Say plainly when none apply.
4. Offer them; do not build them unasked. The owner picks.

Keep the list short: real gaps only, one or two lines each. Not every
change has a match, and saying "checked, nothing else needs it" is a
fine answer.

## The scenarios

**What the farm keeps** (Inventory, `src/screens/Stock.tsx`):
- Animals, one record each (cattle, pigs, sheep, goats, horses): tag,
  weights, breeding, heat, vet/med, sale or close out.
- Herds and flocks, one record for many (layers, broilers, a herd):
  headcount, eggs or milk, feed, members split out.
- Plantings (a crop in a bed or field, for a season): harvest, pull out.
- Land (fields, paddocks, beds).
- Equipment (tractors, vehicles, attachments): maintenance, hour meter.
- Structures (barns, coops, fences).
- Stores, things on hand to be used up: Feed, Hay, Straw, Bedding, Seed,
  Fertilizer, Compost, Medicine, Mineral, Fuel, Parts, and what the farm
  produced (Eggs, Milk, Honey, Meat, Produce). Building supplies,
  Improvements and Utilities are money spent, never on hand.

**What happens on the farm** (Today, the animal or machine pages):
- Buying: the quick Buy sheet, the line-by-line sheet, a scanned receipt
  split into lines, receipts filed for taxes, projects.
- Using things from Stores: feeding, vet/med, maintenance, "Used on" from
  the Stores sheet, and anything applied to a crop or field.
- Producing: collecting eggs, milk, honey; harvesting a planting; meat
  from processing.
- Selling, giving away, eating at home, losing or spoiling.
- Breeding, heat, births and due dates.
- Chores, the calendar, phone notifications.
- Records: every record editable afterwards (Records and the history on
  each page), and Analytics adding it up (costs, what to charge, cost
  per animal or per harvest).

**Who and where:**
- Two or more people on one farm, each on their own phone. A change has
  to sync, and has to make sense to someone who didn't make the record.
- Phones offline in a barn or field; it syncs later.
- An iPhone in dark mode, in a hurry, often one-handed.

## Things that commonly carry over

- A form that takes one item where a job uses several (one bag, one
  part, one medicine).
- A record that can be made but not fully edited afterwards.
- A cost that lands on nothing, so Analytics can't say what something
  cost (seed and fertilizer that never reach a crop).
- Wording written for livestock that reads wrong for crops, machines or
  bought things ("Ate it", "Fed it").
- A screen that doesn't refresh after another screen changes what it
  shows.
- Units: each for parts, lb for feed, gal for fuel and milk, dozen for
  eggs, bales for hay.
