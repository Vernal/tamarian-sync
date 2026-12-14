# Initial mapping

Only needed once, for Webflow items that existed before the sync.

1. Run `npm start -- --dry-run --write-mapping-draft`. It writes `reports/mapping-draft-designs.csv` and
   `reports/mapping-draft-dealers.csv`, suggesting matches by name.
2. Ryan checks the suggestions and fixes any wrong or missing ones.
3. Save the approved rows here as `initial-designs.csv` and `initial-dealers.csv`, keeping the header:
   `open_loom_id,webflow_item_id,feed_name,webflow_name,match`

On its first write the sync puts the Open Loom ID on each mapped item. After that the files aren't used.
Rows with an empty `open_loom_id` or `webflow_item_id` are ignored.
