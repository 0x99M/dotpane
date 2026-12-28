-- LR-59 (OQ-114): a placement with keys connected runs the version they were connected to until
-- the user accepts a newer one. Placements that already have keys are pinned to the version they
-- run now, the pane's newest. Data only: the column exists since the first schema (FR-04.7), and
-- the api of the release before already runs a pinned placement on its pinned version.
UPDATE "instances" AS i
SET "pinned_version_number" = p."latest_version_number"
FROM "panes" AS p
WHERE p."id" = i."pane_id"
  AND i."pinned_version_number" IS NULL
  AND p."latest_version_number" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "instance_secret_bindings" AS b WHERE b."instance_id" = i."id");
