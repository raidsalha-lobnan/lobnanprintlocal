-- Registry evolution: retain existing code, merge and print-order protection.

CREATE TABLE IF NOT EXISTS sync_catalog_admin_migrations (
 workspace text NOT NULL, migration_id text NOT NULL,
 executed_at timestamptz NOT NULL DEFAULT now(),
 backup_file text NOT NULL, summary jsonb NOT NULL,
 PRIMARY KEY(workspace,migration_id)
);
CREATE TABLE IF NOT EXISTS sync_catalog_code_history (
 workspace text NOT NULL, normalized_code text NOT NULL,
 record_id text NOT NULL, code text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,normalized_code,record_id)
);
CREATE TABLE IF NOT EXISTS sync_archived_print_orders (
 workspace text NOT NULL, record_id text NOT NULL, original_version bigint NOT NULL,
 original_value jsonb NOT NULL, migration_id text NOT NULL,
 archived_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,record_id)
);
CREATE TABLE IF NOT EXISTS sync_archived_catalog_item_merges (
 workspace text NOT NULL, from_id text NOT NULL, into_id text NOT NULL,
 original_version bigint NOT NULL, original_value jsonb NOT NULL,
 migration_id text NOT NULL, archived_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace,from_id)
);
CREATE TABLE IF NOT EXISTS sync_catalog_old_code_aliases (
 workspace text NOT NULL, normalized_code text NOT NULL,
 canonical_item_id text NOT NULL, archived_code text NOT NULL,
 PRIMARY KEY(workspace,normalized_code)
);
CREATE OR REPLACE FUNCTION sync_catalog_protect_permanent_identity()
RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE old_code text; new_code text; old_group text; new_group text;
 registry jsonb; old_cat jsonb; new_cat jsonb; selected_prefix text;
BEGIN
 IF NEW.entity='inventory' AND NEW.value IS NOT NULL THEN
   IF EXISTS (SELECT 1 FROM sync_archived_catalog_item_merges m
     WHERE m.workspace=NEW.workspace AND m.from_id=NEW.record_id) THEN
     RAISE EXCEPTION 'MERGED_CATALOG_ID_CANNOT_BE_RESURRECTED';
   END IF;
   new_code:=nullif(btrim(NEW.value->>'code'),'');
   new_group:=nullif(btrim(NEW.value->>'category'),'');
   IF new_code IS NULL OR new_group IS NULL THEN
     RAISE EXCEPTION 'CATALOG_CODE_AND_CATEGORY_REQUIRED';
   END IF;
   IF coalesce(current_setting('lobnan.catalog_admin_migration',true),'')<>'approved'
     AND EXISTS (SELECT 1 FROM sync_catalog_admin_migrations
       WHERE workspace=NEW.workspace AND migration_id='catalog-pri-bok-acc-2026-11-10-v2-105') THEN
     SELECT r.value->'categories' INTO registry FROM sync_records r
       WHERE r.workspace=NEW.workspace AND r.entity='settings' AND r.value IS NOT NULL
       AND r.record_id IN ('global','workspace-settings')
       ORDER BY CASE WHEN r.record_id='global' THEN 0 ELSE 1 END LIMIT 1;
     IF jsonb_typeof(registry)='array' THEN
       SELECT c->>'prefix' INTO selected_prefix FROM jsonb_array_elements(registry) c
         WHERE c->>'id'=new_group LIMIT 1;
     END IF;
     IF selected_prefix IS NULL OR selected_prefix !~ '^[A-Z]{2,8}$'
       OR new_code !~ ('^'||selected_prefix||'-[0-9]{5}$') THEN
       RAISE EXCEPTION 'CATALOG_ONLY_APPROVED_GROUPS_AND_FIVE_DIGIT_SKUS_ALLOWED';
     END IF;
   END IF;
   IF TG_OP='UPDATE' AND OLD.value IS NOT NULL THEN
     old_code:=nullif(btrim(OLD.value->>'code'),'');
     old_group:=nullif(btrim(OLD.value->>'category'),'');
     IF (old_code IS DISTINCT FROM new_code OR old_group IS DISTINCT FROM new_group)
         AND coalesce(current_setting('lobnan.catalog_admin_migration',true),'')<>'approved' THEN
       RAISE EXCEPTION 'PERMANENT_CATALOG_CODE_OR_CATEGORY_CHANGE_BLOCKED';
     END IF;
   END IF;
   IF TG_OP='INSERT' OR old_code IS DISTINCT FROM new_code THEN
     IF EXISTS (SELECT 1 FROM sync_catalog_code_history h
       WHERE h.workspace=NEW.workspace AND h.normalized_code=lower(new_code)
       AND h.record_id<>NEW.record_id)
        OR EXISTS (SELECT 1 FROM sync_records r
       WHERE r.workspace=NEW.workspace AND r.entity='inventory'
       AND r.record_id<>NEW.record_id AND lower(btrim(r.value->>'code'))=lower(new_code)) THEN
       RAISE EXCEPTION 'CATALOG_CODE_ALREADY_RESERVED_FOR_OTHER_ITEM';
     END IF;
   END IF;
   INSERT INTO sync_catalog_code_history(workspace,normalized_code,record_id,code)
     VALUES(NEW.workspace,lower(new_code),NEW.record_id,new_code)
     ON CONFLICT DO NOTHING;
 END IF;
 IF NEW.entity='settings' AND TG_OP='UPDATE'
    AND OLD.value->'categories' IS DISTINCT FROM NEW.value->'categories'
    AND coalesce(current_setting('lobnan.catalog_admin_migration',true),'')<>'approved'
    AND EXISTS (SELECT 1 FROM sync_catalog_admin_migrations
      WHERE workspace=NEW.workspace AND migration_id='catalog-pri-bok-acc-2026-11-10-v2-105') THEN
    IF NEW.record_id<>'global' AND EXISTS(SELECT 1 FROM sync_records r
       WHERE r.workspace=NEW.workspace AND r.entity='settings' AND r.record_id='global' AND r.value IS NOT NULL)
    THEN RAISE EXCEPTION 'CANONICAL_SETTINGS_REQUIRED'; END IF;
    registry:=NEW.value->'categories';
    IF jsonb_typeof(registry) IS DISTINCT FROM 'array' OR jsonb_array_length(registry)=0
    THEN RAISE EXCEPTION 'CATALOG_REGISTRY_INVALID'; END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(registry) c
      WHERE nullif(btrim(c->>'id'),'') IS NULL OR nullif(btrim(c->>'name'),'') IS NULL
       OR COALESCE(c->>'prefix','') !~ '^[A-Z]{2,8}
 END IF;
 IF NEW.entity='printOrders' AND NEW.value IS NOT NULL
   AND EXISTS (SELECT 1 FROM sync_archived_print_orders a
     WHERE a.workspace=NEW.workspace AND (
       a.record_id=NEW.record_id
       OR (nullif(NEW.value->>'orderNumber','') IS NOT NULL
         AND a.original_value->>'orderNumber'=NEW.value->>'orderNumber')
     )) THEN
   RAISE EXCEPTION 'ARCHIVED_PRINT_ORDER_CANNOT_BE_RESURRECTED';
 END IF;
 RETURN NEW;
END;
$guard$;
DROP TRIGGER IF EXISTS sync_catalog_permanent_identity_guard ON sync_records;
CREATE TRIGGER sync_catalog_permanent_identity_guard
 BEFORE INSERT OR UPDATE OF value ON sync_records
 FOR EACH ROW EXECUTE FUNCTION sync_catalog_protect_permanent_identity();

       OR c->>'prefix' IN ('TEX','STA','STAT','CAT','PRA','ITM','COPY','SVC'))
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(registry) c GROUP BY c->>'id' HAVING count(*)>1)
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(registry) c GROUP BY c->>'prefix' HAVING count(*)>1)
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(registry) c GROUP BY lower(btrim(c->>'name')) HAVING count(*)>1)
    THEN RAISE EXCEPTION 'CATALOG_CATEGORY_DUPLICATE_OR_INVALID'; END IF;
    FOR old_cat IN SELECT * FROM jsonb_array_elements(OLD.value->'categories') LOOP
      SELECT c INTO new_cat FROM jsonb_array_elements(registry) c WHERE c->>'id'=old_cat->>'id';
      IF new_cat IS NULL THEN RAISE EXCEPTION 'CATALOG_CATEGORY_REMOVAL_BLOCKED'; END IF;
      IF old_cat->>'prefix' IS DISTINCT FROM new_cat->>'prefix' THEN
        IF old_cat->>'id' IN ('print_raw','stationery','office_supplies')
          OR EXISTS(SELECT 1 FROM sync_records r WHERE r.workspace=NEW.workspace AND r.entity='inventory'
            AND r.value->>'category'=old_cat->>'id')
          OR EXISTS(SELECT 1 FROM sync_catalog_code_history h WHERE h.workspace=NEW.workspace
            AND h.normalized_code LIKE lower(old_cat->>'prefix')||'-%')
        THEN RAISE EXCEPTION 'CATALOG_USED_PREFIX_IMMUTABLE'; END IF;
      END IF;
    END LOOP;
    FOR new_cat IN SELECT * FROM jsonb_array_elements(registry) LOOP
      IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(OLD.value->'categories') c
         WHERE c->>'id'=new_cat->>'id' AND c->>'prefix'=new_cat->>'prefix')
         AND EXISTS(SELECT 1 FROM sync_catalog_code_history h WHERE h.workspace=NEW.workspace
           AND h.normalized_code LIKE lower(new_cat->>'prefix')||'-%')
      THEN RAISE EXCEPTION 'CATALOG_PREFIX_ALREADY_RESERVED'; END IF;
    END LOOP;
 END IF;
 IF NEW.entity='printOrders' AND NEW.value IS NOT NULL
   AND EXISTS (SELECT 1 FROM sync_archived_print_orders a
     WHERE a.workspace=NEW.workspace AND (
       a.record_id=NEW.record_id
       OR (nullif(NEW.value->>'orderNumber','') IS NOT NULL
         AND a.original_value->>'orderNumber'=NEW.value->>'orderNumber')
     )) THEN
   RAISE EXCEPTION 'ARCHIVED_PRINT_ORDER_CANNOT_BE_RESURRECTED';
 END IF;
 RETURN NEW;
END;
$guard$;
DROP TRIGGER IF EXISTS sync_catalog_permanent_identity_guard ON sync_records;
CREATE TRIGGER sync_catalog_permanent_identity_guard
 BEFORE INSERT OR UPDATE OF value ON sync_records
 FOR EACH ROW EXECUTE FUNCTION sync_catalog_protect_permanent_identity();
