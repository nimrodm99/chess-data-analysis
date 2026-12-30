{% snapshot snap_countries %}

{{
    config(
        target_schema=target.schema,
        unique_key='country_code',
        strategy='check',
        check_cols=['population_2024', 'country_name_en', 'country_name_he', 'region_en']
    )
}}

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
    flag_emoji
from {{ ref('seed_countries') }}

{% endsnapshot %}
