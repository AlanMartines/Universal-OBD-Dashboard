-- Vida do óleo pelo uso (src/oil-life.js, regras em src/oil-life.json, cópia do app). Cada viagem guarda quanto tempo
-- o motor ficou ligado, em marcha lenta, frio e em rotação alta; viagens resumidas antes desta migração ficam com NULL
-- (contam só pelos km). O item do óleo é marcado pelo desgaste (wear) e guarda o óleo do manual; cada troca guarda o
-- óleo colocado (viscosidade, base e classificação API).
ALTER TABLE trips ADD COLUMN engine_s double precision CHECK (engine_s IS NULL OR engine_s >= 0);
ALTER TABLE trips ADD COLUMN idle_s double precision CHECK (idle_s IS NULL OR idle_s >= 0);
ALTER TABLE trips ADD COLUMN cold_s double precision CHECK (cold_s IS NULL OR cold_s >= 0);
ALTER TABLE trips ADD COLUMN high_rpm_s double precision CHECK (high_rpm_s IS NULL OR high_rpm_s >= 0);

ALTER TABLE maintenance_items ADD COLUMN wear text CHECK (wear IS NULL OR wear IN ('engine_oil'));
-- Viscosidades aceitas pelo manual, separadas por vírgula ("5W-30,5W-40")
ALTER TABLE maintenance_items ADD COLUMN oil_viscosity text CHECK (oil_viscosity IS NULL OR char_length(oil_viscosity) BETWEEN 1 AND 60);
ALTER TABLE maintenance_items ADD COLUMN oil_api_min text CHECK (oil_api_min IS NULL OR char_length(oil_api_min) BETWEEN 1 AND 4);

ALTER TABLE maintenance_records ADD COLUMN oil_viscosity text CHECK (oil_viscosity IS NULL OR char_length(oil_viscosity) BETWEEN 1 AND 20);
ALTER TABLE maintenance_records ADD COLUMN oil_base text CHECK (oil_base IS NULL OR oil_base IN ('mineral', 'semissintetico', 'sintetico'));
ALTER TABLE maintenance_records ADD COLUMN oil_api text CHECK (oil_api IS NULL OR char_length(oil_api) BETWEEN 1 AND 4);
