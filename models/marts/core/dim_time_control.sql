select
    'rapid' as time_control,
    'Rapid' as label_en,
    'ראפיד (מהיר)' as label_he,
    '10+ minutes per player' as description_en,
    '10+ דקות לשחקן' as description_he,
    1 as sort_order

union all

select
    'blitz' as time_control,
    'Blitz' as label_en,
    'בליץ' as label_he,
    '3–9 minutes per player' as description_en,
    '3–9 דקות לשחקן' as description_he,
    2 as sort_order

union all

select
    'bullet' as time_control,
    'Bullet' as label_en,
    'בולט' as label_he,
    'Under 3 minutes per player' as description_en,
    'פחות מ-3 דקות לשחקן' as description_he,
    3 as sort_order
