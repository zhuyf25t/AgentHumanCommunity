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

.hall out geom;
