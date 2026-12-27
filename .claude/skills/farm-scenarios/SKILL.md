---
name: farm-scenarios
description: After making or proposing any change to FarmHand's app (a form, a button, a calculation, a screen), compare it against every farm type in the list here, one by one, and say which could benefit. Use whenever the owner asks for a change, reports something missing or confusing, or makes a suggestion, before reporting the change as done. Questions go to the owner.
---

# Check the change against the rest of the farm

The owner asked for this: a fix made for one corner of the farm (an oil
change on the tractor) is usually wanted somewhere else too (fertilizer on
a planting, grain and hay at one feeding). When you make or propose a
change, go through the scenarios below and say which others could use the
same change, or a version of it.

## How

1. Finish (or plan) the change asked for.
2. Go through **every entry in "Farm types" below, one by one** — the
   owner asked for this explicitly, every change, no skipping. For each:
   could this style of farming benefit from the same change, as it is
   or with a tweak (different wording, a different unit, a different
   picker list)? Check the code, not memory: open the form or query and
   look at how that farm type actually goes through it.
3. Then the "Running the farm" entries and "Who and where" below.
4. In the reply, after reporting the change itself, add a short list:
   which farm types could use it, what it would look like there, and
   why it would help. Most important first. Say plainly which were
   checked and need nothing ("checked all 18; only crops and hay would
   use this").
5. Offer them; do not build them unasked. The owner picks.

**Questions go to the owner.** When it isn't clear whether a farm type
would want the change, or how it should work for them (how a beekeeper
records a hive inspection, whether hay is fed by the bale or the pound),
don't guess: ask with the AskUserQuestion tool, a short question with
concrete options to pick from. When it's open-ended — more an idea than
a choice — say so and offer to brainstorm it together instead of
picking an answer.

Keep the list short: real gaps only, one or two lines each.

## Farm types

Every kind of farming the app is set up for (the species, crops and
kinds it ships with in `db/seedLocal.ts`; a farm can add its own). Compare
each change against every one of these.

**Livestock**
1. Beef cattle — animals one by one, or a herd: tag, weights, breeding,
   heat, due to calve, vet/med, sale, cost to raise.
2. Dairy cattle — the same, plus milk collected.
3. Hogs — weights, breeding, heat, farrowing, feed costs, sale by
   hanging weight.
4. Sheep, meat or wool — breeding, heat (17-day cycle), lambing, vet/med.
5. Goats, meat or dairy — breeding, heat, kidding, milk.
6. Horses and donkeys — breeding, heat, foaling, vet/med.
7. Rabbits — breeding and kindling; no heat cycle.

**Poultry**
8. Laying hens — a flock: eggs collected, egg sales, feed costs.
9. Broilers — a batch: headcount, feed, processing, meat sales.
10. Ducks and quail, eggs or meat — eggs or meat, incubation and hatch.
11. Turkeys and geese — meat, incubation and hatch.

**Bees**
12. Honeybees — hives: honey harvested and sold. (Thin: no inspections,
    queens or treatments yet.)

**Crops**
13. Vegetables and market garden — tomato, lettuce, peppers, squash,
    sweet corn, potatoes, onions, garlic, beans, peas…: plantings by bed
    or field, harvests, produce sales.
14. Fruit and orchard — apple, pear, peach, plum, grape, strawberry,
    raspberry, blueberry: harvests, sales.
15. Perennials and herbs — asparagus, rhubarb, herbs: harvests over the
    years.
16. Grain and field crops — wheat, oats, rye, sunflower, cover crops:
    plantings by field, harvests.
17. Hay and pasture — a hayfield is Land: "Cut hay" records each
    cutting in bales into Stores, ready to feed; what's applied to the
    field gives a cost per bale (purchase price of the land left out).
    Each cutting carries a "worth per bale" (the field's cost so far, or
    a market price), and feeding that hay charges the animals at it.
    The same "worth per …" is on every planting harvest and on milk (cow
    page and Today's Milk/Pick buttons, remembering the last one), and
    Feed offers the farm's own milk and produce, so grain, cull produce
    and milk fed to animals cost them something too.
    (Crops 13–17: "Apply" on a planting or field puts seed, fertilizer,
    compost, lime, mulch or a spray on it from Stores, so a crop's cost
    is counted. Still thin: no spraying records beyond that, no yields per
    acre.)

**Running the farm** (every type above uses these)
18. Equipment — tractors, vehicles, attachments: maintenance, hour
    meter, parts.
19. Structures — barns, coops, sheds, fences ("Buildings & fences" in
    Inventory): Maintenance, drawing on Stores, with no hour meter.
20. Land — fields, paddocks, beds.
21. Stores — feed, hay, straw, bedding, seed, fertilizer, compost,
    medicine, mineral, fuel, parts.
22. Money spent on the place — building supplies, improvements,
    utilities; projects like a barn or a fence line.
23. Food kept or sold — meat in the freezer, canned goods; processing:
    canning, curing, smoking, cheesemaking.

Keep this list current: when the app gains a species, a crop or a kind
of record, add it here in the same change.

## Where things live in the app

**What the farm keeps** (Inventory, `src/screens/Stock.tsx`):
- Animals, one record each (cattle, pigs, sheep, goats, horses): tag,
  weights, breeding, heat, vet/med, sale or close out.
- Herds and flocks, one record for many (layers, broilers, a herd):
  headcount, eggs or milk, feed, members split out.
- Plantings (a crop in a bed or field, for a season): harvest, apply,
  pull out.
- Land (fields, paddocks, beds): apply, cut hay.
- Equipment (tractors, vehicles, attachments): maintenance, hour meter.
- Structures (barns, coops, sheds, fences): maintenance.
- Stores, things on hand to be used up: Feed, Hay, Straw, Bedding, Seed,
  Fertilizer, Compost, Medicine, Mineral, Fuel, Parts, and what the farm
  produced (Eggs, Milk, Honey, Meat, Produce). Building supplies,
  Improvements and Utilities are money spent, never on hand.

**What happens on the farm** (Today, the animal or machine pages):
- Buying: the quick Buy sheet, the line-by-line sheet, a scanned receipt
  split into lines, receipts filed for taxes, projects.
- Taxes: Analytics > Receipts > "For taxes" exports every purchase and
  sale for a year with its suggested Schedule F line (lib/taxYear.ts).
  A new kind of purchase or sale needs a line there too. Years are the
  farm's own (lib/farmYear.ts), never substr(timestamp, 1, 4).
  Every form that records money has a Date (screens/DateField.tsx), so
  a purchase from 12/28 entered on 1/4 lands in last year; a new one
  needs it too.
- Using things from Stores: feeding (several feeds at once, each its own
  record), vet/med, maintenance, apply on a crop or field, "Used on" from
  the Stores sheet. All take several items at once.
- Several animals at once: Today's Vet/Med and Feed, and the Stores
  sheet's "Used on", tick as many as it went to ("All Goats (3)", a herd,
  individuals); the cost is split evenly.
- Weigh day: Today's Weigh ticks animals (one by one, not flocks) and
  gives each a weight box with its last weight and the gain.
- Producing: collecting eggs, milk, honey; harvesting a planting; meat
  from processing.
- Selling, giving away, eating at home, losing or spoiling.
- Breeding, heat, births and due dates.
- Chores, the calendar, phone notifications. Heat reminders repeat every
  cycle until she's bred or they're stopped on her page. Births alert a
  week ahead and on the due date.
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
