# Demo dealers

Two extra sample dealers for trying several dealers side by side. Each folder holds what a new dealer
uploads after the App admin adds them:

- `catalogue.csv`: products, packs, prices and the names shops use (Dashboard → Catalogue → Bulk upload).
- `shops.csv`: the dealer's shops (Dashboard → Retailers → Bulk upload).

**Prices and pack sizes are placeholders**, not the companies' real figures. Shop names and the
`90030 1000x` phone numbers are made up. Sri Murugan Stores and Selvam Departmental are in both lists,
so they show how one shop orders from two dealers in the shop app.

Load from the terminal (local) instead of the dashboard:

```
pnpm user:create --tenant "Sakthi Agencies" --email owner@sakthi.local --name "Sakthi Owner"
pnpm catalogue:import --tenant "Sakthi Agencies" --file data/demo/sakthi-agencies/catalogue.csv
pnpm retailers:import --tenant "Sakthi Agencies" --file data/demo/sakthi-agencies/shops.csv
```

Same for "Lakshmi Distributors" with `data/demo/lakshmi-distributors/`.
