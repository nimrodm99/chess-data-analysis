select
    country_code,
    iso3_code,
    iso_numeric,
    country_name_en,
    country_name_he,
    region_en,
    region_he,
    population_2024,
    population_source,
    flag_emoji,
    coalesce(country_code = 'IL', false) as is_israel
from {{ ref('seed_countries') }}
