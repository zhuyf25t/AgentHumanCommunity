[out:json][timeout:45];
(
  way["amenity"="university"]["name"="清华大学"](39.98,116.29,40.03,116.35);
  rel["amenity"="university"]["name"="清华大学"](39.98,116.29,40.03,116.35);
);
map_to_area -> .campus;
(
  way(area.campus)["building"]["name"="大礼堂"];
  way(area.campus)["building"]["name:zh"="大礼堂"];
  rel(area.campus)["type"="multipolygon"]["building"]["name"="大礼堂"];
  rel(area.campus)["type"="multipolygon"]["building"]["name:zh"="大礼堂"];
)->.hall;

// SNAPSHOT
(
  .hall;
  way(40.00131456262439,116.31650933573475,40.003576187375614,116.3200274475986);
  rel["type"="multipolygon"](40.00131456262439,116.31650933573475,40.003576187375614,116.3200274475986);
);
out geom;
