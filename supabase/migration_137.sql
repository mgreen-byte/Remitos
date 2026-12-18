-- migration_137: El Campito - MST con el domicilio fiscal exacto de la constancia del CAI (PV 0039).
update public.plantas set domicilio_fiscal = 'RUTA NACIONAL N° 8 KM 357,200 | (2600) VENADO TUERTO | SANTA FE'
  where id = '63440ee1-a8a1-4df5-b118-39bbda556248';
