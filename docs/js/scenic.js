// Things worth looking up for along a route, and how much of a journey is in
// daylight. A landmark is matched to whichever saved route line passes close
// to it; the time comes from the timetable and the side (left or right) from
// the direction of travel, so it is right in either direction.
// Public geography only. Positions are approximate.
import { haversine, bearing } from './geo.js'
import { journeyAt } from './engine.js'
import { sunAlt, lightOf } from './sun.js'

// m: modes it can be seen from · r: how close the line must pass (km) · w: what it is like in winter or at night
// on: we pass through or at it · sea: open water where a ship can move · ns: position too rough to name a side
export const SIGHTS = [
  // Oslo – Bergen railway
  { n: 'Lieråsen tunnel', lat: 59.8035, lon: 10.324, m: 'train', r: 6, t: 'Tunnel of 10.7 km opened in 1973, Norway\'s longest rail tunnel until 1999.', on: true },
  { n: 'Drammenselva', lat: 59.7545, lon: 10.017, m: 'train', r: 2.0, t: 'The river is crossed on the bridge into Drammen, then followed past Mjøndalen to Hokksund.', w: 'Only town lights on the water.' },
  { n: 'Tyrifjorden', lat: 60.0333, lon: 10.1333, m: 'train', r: 7, t: 'One of Norway\'s largest lakes, about 137 km² and up to 295 m deep. The line follows its west shore.' },
  { n: 'Hønefoss junction', lat: 60.1689, lon: 10.2494, m: 'train', r: 2.5, t: 'Here the line meets the 1909 link from Roa, the original Bergen line route to Oslo, now used by freight only.', on: true },
  { n: 'Krøderen', lat: 60.32, lon: 9.64, m: 'train', r: 2.0, t: 'Lake 41 km long at the foot of Hallingdal; the line runs along its shore to Gulsvik.', w: 'Frozen, and passed in the first twilight.' },
  { n: 'Gulsvik', lat: 60.383, lon: 9.605, m: 'train', r: 2.5, t: 'The entrance to Hallingdal at the north end of Krøderen. The line from Bergen ended here in 1908–09.', on: true },
  { n: 'Hallingdalselva', lat: 60.5, lon: 9.2, m: 'train', r: 2.5, t: 'The main river of Hallingdal, followed upstream from Gulsvik; it widens into Brommafjorden south of Nesbyen.', w: 'Partly iced.', on: true },
  { n: 'Nesbyen', lat: 60.5769, lon: 9.1136, m: 'train', r: 2.5, t: 'Station at 168 m. Nesbyen holds Norway\'s heat record, 35.6 °C in 1970, and has very cold winters.', w: 'The first stop in usable light.', on: true },
  { n: 'Gol', lat: 60.6992, lon: 8.9714, m: 'train', r: 2.5, t: 'Station at 207 m, the stop for Hemsedal. The valley turns west and the line begins its climb of about 590 m to Geilo.', on: true },
  { n: 'Torpo stave church', lat: 60.664, lon: 8.7084, m: 'train', r: 2.0, t: 'Stave church from 1192, the oldest building in Hallingdal, beside the newer church.', w: 'A brief glimpse at best.' },
  { n: 'Strandafjorden', lat: 60.6099, lon: 8.515, m: 'train', r: 2.3, t: 'Regulated lake at 444 m just west of Ål.', w: 'Frozen.' },
  { n: 'Ustedalsfjorden', lat: 60.527, lon: 8.18, m: 'train', r: 2.0, t: 'The lake below Geilo (794 m), with ski slopes on both sides of the valley.', w: 'Frozen, with ski tracks on the ice.' },
  { n: 'The tree line', lat: 60.505, lon: 8.1, m: 'train', r: 2.5, t: 'The birch forest thins out on the climb from 794 m to 990 m. The next 100 km or so, to Mjølfjell, is above the tree line.', on: true },
  { n: 'Ustevatn', lat: 60.485, lon: 8.0128, m: 'train', r: 2.0, t: 'Lake at 985 m beside Ustaoset, where the rails from east and west were joined in 1907.', w: 'Frozen and snow-covered.' },
  { n: 'Hallingskarvet', lat: 60.6167, lon: 7.75, m: 'train', r: 14.3, t: 'Mountain wall 35 km long, highest point Folarskardnuten at 1,933 m; a national park since 2006.', w: 'Needs clear weather.' },
  { n: 'Haugastøl and Rallarvegen', lat: 60.5114, lon: 7.8699, m: 'train', r: 2.5, t: 'Station at 988 m. Rallarvegen, the navvies\' construction road of 82 km to Flåm, starts here, and the main road leaves the line.', w: 'Rallarvegen is buried in snow.', on: true },
  { n: 'Hardangerjøkulen', lat: 60.55, lon: 7.4167, m: 'train', r: 11.1, t: 'Ice cap reaching 1,863 m, about 73 km². Its outlets Blåisen and Midtdalsbreen face Finse across the lake.', w: 'White on white: needs clear weather.' },
  { n: 'Finse', lat: 60.6019, lon: 7.5036, m: 'train', r: 2.5, t: 'Norway\'s highest station, 1,222 m, with no road. The hotel Finse 1222 and the navvy museum stand by the platform, the lake Finsevatnet just below.', on: true },
  { n: 'Finse tunnel', lat: 60.6231, lon: 7.4053, m: 'train', r: 2.5, t: 'Tunnel of 10.3 km opened in 1993, with today\'s highest point of the line, 1,237 m, inside it.', on: true },
  { n: 'Snow sheds', lat: 60.65, lon: 7.28, m: 'train', r: 2.5, t: 'Timber and concrete sheds over the track: 28 km of sheds and 60 km of snow fences were built between Geilo and Mjølfjell.', w: 'They block the view for long stretches.', on: true },
  { n: 'Hallingskeid', lat: 60.667, lon: 7.25, m: 'train', r: 2.5, t: 'Station at 1,110 m inside a snow shed. A train and the shed burned here in June 2011.', w: 'Little to see from inside the shed.', on: true },
  { n: 'Kleivagjelet', lat: 60.7, lon: 7.2, m: 'train', r: 2.5, t: 'Gorge of the Moldåa between Hallingskeid and Myrdal. The line passes in tunnels and sheds, the old road on a ledge.', w: 'Only glimpses between the sheds.', on: true },
  { n: 'Myrdal', lat: 60.7353, lon: 7.1228, m: 'train', r: 2.5, t: 'Mountain junction at 867 m with no road, where the 20 km Flåm railway (1940) drops to the Sognefjord.', on: true },
  { n: 'Gravhals tunnel', lat: 60.7305, lon: 7.0677, m: 'train', r: 2.5, t: 'Tunnel of 5,311 m that took about ten years to build. It comes out at Upsete, at the head of Raundalen.', on: true },
  { n: 'Raundalen', lat: 60.6944, lon: 6.8411, m: 'train', r: 2.5, t: 'The valley followed down to Voss, with the river below the track. Mjølfjell station lies at 627 m.', w: 'Deep snow.', on: true },
  { n: 'Reimegrend', lat: 60.6781, lon: 6.7314, m: 'train', r: 2.5, t: 'Halt in the middle of Raundalen, where the line is back in forest and the valley sides are at their steepest.', on: true },
  { n: 'Voss', lat: 60.6292, lon: 6.41, m: 'train', r: 2.5, t: 'Station at 57 m. The stone church Vangskyrkja (1277) is nearby, and a gondola rises from the station to Hanguren.', on: true },
  { n: 'Vangsvatnet', lat: 60.6133, lon: 6.3811, m: 'train', r: 2.0, t: 'Lake of about 8 km² at 47 m; the line follows its shore to the outlet at Bulken.', w: 'May be partly frozen.' },
  { n: 'Evangervatnet', lat: 60.65, lon: 6.0633, m: 'train', r: 2.0, t: 'Lake on the river Vosso, which the line follows from Bulken.', ns: true },
  { n: 'Bolstadfjorden', lat: 60.636, lon: 5.945, m: 'train', r: 2.0, t: 'The first salt water of the journey: the Vosso reaches the fjord at Bolstadøyri.' },
  { n: 'Trollkona tunnel', lat: 60.6122, lon: 5.8871, m: 'train', r: 2.5, t: 'Tunnel of 8,043 m opened in 1987, replacing the old line along Bolstadfjorden.', on: true },
  { n: 'Dale', lat: 60.5865, lon: 5.8163, m: 'train', r: 2.5, t: 'Textile town, home of the knitwear maker Dale of Norway (1879). The line then follows the Dalevågen inlet.', on: true },
  { n: 'Veafjorden', lat: 60.515, lon: 5.72, m: 'train', r: 2.0, t: 'Fjord arm between the mainland and the island of Osterøy; the line hugs the shore through many short tunnels.' },
  { n: 'Vaksdal mill', lat: 60.4786, lon: 5.7355, m: 'train', r: 2.0, t: 'Large grain mill founded in 1871 on the fjord at Vaksdal station.' },
  { n: 'Osterøy bridge', lat: 60.425, lon: 5.5353, m: 'train', r: 3.1, t: 'Suspension bridge of 1,065 m to the island of Osterøy, opened 1997.', w: 'Glimpses only, between tunnels.' },
  { n: 'Ulriken tunnel', lat: 60.405, lon: 5.41, m: 'train', r: 2.5, t: 'Tunnel of 7,670 m under Ulriken (643 m), opened 1964 with a second tube in 2020. It ends just before the station.', on: true },
  // Trondheim – Oslo railway
  { n: 'Skansen bridge', lat: 63.4325, lon: 10.3758, m: 'train', r: 2.5, t: 'Railway lift bridge from 1918 over the canal mouth just west of the station; the fjord opens beside it.', w: 'Twilight and city lights at this hour.', on: true },
  { n: 'Gaula and Gauldalen', lat: 63.283, lon: 10.265, m: 'train', r: 2.8, t: 'Salmon river followed from Melhus to Støren through broad farmland.', w: 'Dawn light; the river is partly iced.' },
  { n: 'Gulfoss tunnel', lat: 63.1186, lon: 10.2446, m: 'train', r: 2.5, t: 'The line crosses the Gaula on a 72 m bridge, then runs 701 m in tunnel past the Gaulfossen rapids.', on: true },
  { n: 'Støren', lat: 63.042, lon: 10.285, m: 'train', r: 2.5, t: 'Junction where the Røros line (1877) leaves up Gauldalen; the Dovre line (1921) turns south into Soknedal.', w: 'Sunrise is about now.', on: true },
  { n: 'Soknedal', lat: 62.95, lon: 10.183, m: 'train', r: 2.5, t: 'Narrow wooded valley of the Sokna; the line climbs steadily towards the watershed at Berkåk.', w: 'Snow-laden spruce forest.', on: true },
  { n: 'Berkåk', lat: 62.8247, lon: 10.0122, m: 'train', r: 2.5, t: 'On the divide between the Gaula and Orkla river basins; the station opened with the line in 1921.', on: true },
  { n: 'Orkla bridge', lat: 62.77, lon: 9.995, m: 'train', r: 2.5, t: 'Stone arch railway bridge built 1911–16 with a 60 m span, about 50 m above the river Orkla near Ulsberg.', w: 'A deep ravine: look down on either side.', on: true },
  { n: 'Oppdal', lat: 62.594, lon: 9.691, m: 'train', r: 2.5, t: 'Mountain town at about 545 m with one of Norway\'s largest alpine ski areas on the hills around it.', w: 'Ski season: the pistes are lit.', on: true },
  { n: 'Driva and Drivdalen', lat: 62.35, lon: 9.62, m: 'train', r: 2.0, t: 'Steep-sided, gorge-like valley. The line climbs along one side above the river Driva, with the E6 road on the other bank.', w: 'Frozen waterfalls and ice on the river.', ns: true },
  { n: 'Kongsvoll', lat: 62.3069, lon: 9.6061, m: 'train', r: 2.5, t: 'Remote station at 886 m, opened 1921: the gateway to Dovrefjell–Sunndalsfjella National Park.', w: 'Deep snow.', on: true },
  { n: 'Kongsvold Fjeldstue', lat: 62.3033, lon: 9.6056, m: 'train', r: 2.0, t: 'Historic mountain lodge on the old King\'s Road, with an alpine botanical garden, just below the station.', w: 'The garden is under snow.' },
  { n: 'Musk ox country', lat: 62.27, lon: 9.52, m: 'train', r: 6.3, t: 'Norway\'s wild musk oxen live in the national park beside the line. Dark dots on the slopes are occasionally seen from the train.', w: 'They stand out against the snow; binoculars help.' },
  { n: 'Snøhetta', lat: 62.3197, lon: 9.2675, m: 'train', r: 30.3, t: '2,286 m, the highest mountain in Norway outside Jotunheimen, seen across the open plateau around Hjerkinn.', w: 'In clear weather only, under a low midday sun.' },
  { n: 'Hjerkinn and the Dovrefjell plateau', lat: 62.22, lon: 9.5408, m: 'train', r: 2.5, t: 'Highest station on the line at 1,017 m; the summit of the line (about 1,024 m) is just to the north. Treeless plateau all round.', w: 'Drifting snow, often very cold.', on: true },
  { n: 'Fokstumyra', lat: 62.1188, lon: 9.2658, m: 'train', r: 2.3, t: 'Mountain wetland and Norway\'s first nature reserve (1923), protected because of what the railway did to it.', w: 'A flat white expanse; the birds are gone.' },
  { n: 'Dombås', lat: 62.0739, lon: 9.1244, m: 'train', r: 2.5, t: 'Junction at 659 m, where the 114 km Rauma line to Åndalsnes (1924) branches off.', on: true },
  { n: 'Dovre church', lat: 61.9886, lon: 9.2481, m: 'train', r: 2.0, t: 'Timber cross-shaped church from 1736, clad in slate, in Dovre village beside the line.', ns: true },
  { n: 'Rosten', lat: 61.9, lon: 9.39, m: 'train', r: 2.0, t: 'Narrow, steep gorge of the river Lågen, with the railway on one side and the E6 road on the other.', w: 'In shade all day, with ice in the rapids.' },
  { n: 'Sel', lat: 61.845, lon: 9.44, m: 'train', r: 2.5, t: 'The setting of Sigrid Undset\'s Kristin Lavransdatter. The medieval farm Jørundgard was built here for the 1995 film.', on: true },
  { n: 'Otta', lat: 61.7717, lon: 9.5361, m: 'train', r: 2.5, t: 'Town where the river Otta meets the Lågen: the gateway to Rondane and Jotunheimen.', on: true },
  { n: 'Sjoa', lat: 61.6803, lon: 9.549, m: 'train', r: 2.5, t: 'The mouth of the Sjoa, Norway\'s best-known rafting river. The line crosses the Lågen here.', w: 'The river is low and iced.', on: true },
  { n: 'Kvam', lat: 61.665, lon: 9.701, m: 'train', r: 2.5, t: 'Village where British and Norwegian troops fought German forces on 25–26 April 1940. The church burned and was rebuilt in 1952.', on: true },
  { n: 'Vinstra', lat: 61.5958, lon: 9.7497, m: 'train', r: 2.5, t: 'Peer Gynt country: the folk figure behind Ibsen\'s play is tied to farms here.', on: true },
  { n: 'Hundorp', lat: 61.5488, lon: 9.9662, m: 'train', r: 2.3, t: 'Saga-age chieftain\'s seat with large burial mounds, where King Olav met Dale-Gudbrand in 1021.' },
  { n: 'Randklev bridge', lat: 61.5188, lon: 10.1425, m: 'train', r: 2.5, t: 'Steel bridge of 172 m over the Lågen. It collapsed in the storm Hans on 14 August 2023 and reopened on 20 May 2024.', on: true },
  { n: 'Ringebu stave church', lat: 61.5093, lon: 10.173, m: 'train', r: 3.9, t: 'Stave church from about 1220 with a red 17th-century spire, on the hillside across the river.', w: 'Dark timber against snow: a brief, distant view at best.' },
  { n: 'Kvitfjell downhill course', lat: 61.4619, lon: 10.1317, m: 'train', r: 2.3, t: 'The 1994 Olympic downhill, 3.0 km long with an 838 m drop. The chairlift starts about 100 m from the platform.', w: 'Peak ski season.' },
  { n: 'Losna', lat: 61.3667, lon: 10.25, m: 'train', r: 2.0, t: 'Long, narrow lake formed by the Lågen between Fåvang and Tretten, followed by the line.', w: 'Usually frozen and snow-covered.', ns: true },
  { n: 'Hunderfossen', lat: 61.2231, lon: 10.4378, m: 'train', r: 2.5, t: 'Station by the family park with its giant troll and a 280 m power-station dam. The 1994 Olympic bobsleigh track is on the hillside.', w: 'The park has a winter season with ice sculptures.', on: true },
  { n: 'Lysgårdsbakkene', lat: 61.1247, lon: 10.488, m: 'train', r: 4.2, t: 'Twin Olympic ski jumps on the hillside above Lillehammer, where the 1994 opening ceremony was held.', w: 'Often floodlit; a glimpse at best.' },
  { n: 'Mjøsa', lat: 60.96, lon: 10.58, m: 'train', r: 9, t: 'Norway\'s largest lake, about 365 km² and 117 km long. The line follows its east shore to Hamar and again further south.', w: 'Low sun over the water; ice only in the bays.' },
  { n: 'Mjøsbrua', lat: 60.9283, lon: 10.6658, m: 'train', r: 4.2, t: 'Road bridge of 1,421 m carrying the E6 across Mjøsa at Moelv, opened 1985.' },
  { n: 'Mjøstårnet', lat: 60.8774, lon: 10.9309, m: 'train', r: 2.5, t: 'Timber tower of 85.4 m and 18 storeys in Brumunddal, the world\'s tallest wooden building when it opened in 2019.' },
  { n: 'Domkirkeodden', lat: 60.7928, lon: 11.0386, m: 'train', r: 2.5, t: 'Ruins of Hamar\'s medieval cathedral under a glass shelter on a headland in the lake.', w: 'A glimpse at best.' },
  { n: 'Vikingskipet', lat: 60.7932, lon: 11.0998, m: 'train', r: 2.1, t: 'The 1994 Olympic speed-skating hall, shaped like an upturned Viking ship.', w: 'Sunset is about now; lit after dusk.' },
  { n: 'Hedemarken', lat: 60.719, lon: 11.19, m: 'train', r: 2.5, t: 'Some of Norway\'s best farmland, with large historic farms.', w: 'Dusk over snow-covered fields.', on: true },
  { n: 'Minnevika bridge', lat: 60.404, lon: 11.23, m: 'train', r: 2.5, t: 'Norway\'s longest railway bridge, 836 m, opened in October 2023 where Mjøsa drains into the river Vorma.', w: 'Deep twilight.', on: true },
  { n: 'Eidsvoll', lat: 60.33, lon: 11.259, m: 'train', r: 2.5, t: 'Town on the Vorma where the Gardermoen high-speed line begins. The building where the 1814 constitution was signed is a few km away, out of sight.', w: 'Nearly dark.', on: true },
  { n: 'Gardermoen line', lat: 60.193, lon: 11.097, m: 'train', r: 2.5, t: 'Norway\'s first high-speed line (1998), 64 km long and built for 210 km/h. The station lies under the airport terminal.', on: true },
  { n: 'Romeriksporten', lat: 59.93, lon: 10.9, m: 'train', r: 2.5, t: 'Rail tunnel of 14.6 km, opened 1999, that brings the train almost into the city.', on: true },
  // Flåm railway
  { n: 'Kjosfossen', short: true, lat: 60.7470, lon: 7.1356, m: 'train', r: 0.8, t: 'Waterfall right by the platform. The train usually stops for photos; partly frozen in winter.', on: true },
  { n: 'Myrdalsberget', short: true, lat: 60.741, lon: 7.128, m: 'train', r: 1.2, t: 'The old navvy road climbs the wall in 21 hairpin bends.' },
  { n: 'Rjoandefossen', short: true, lat: 60.803, lon: 7.125, m: 'train', r: 2, t: 'Waterfall with a free fall of about 140 m.' },
  { n: 'Flåm church', short: true, lat: 60.8371, lon: 7.1218, m: 'train', r: 1.2, t: 'Dark wooden church from the 1660s in the old village.' },
  // Voss – Gudvangen road
  { n: 'Tvindefossen', lat: 60.727, lon: 6.486, m: 'bus', r: 1.2, t: 'Stepped waterfall right beside the road.' },
  { n: 'Oppheimsvatnet', lat: 60.775, lon: 6.59, m: 'bus', r: 2.5, t: 'Mountain lake along the road.' },
  { n: 'Stalheim', lat: 60.835, lon: 6.681, m: 'bus', r: 2.5, t: 'The valley drops away into Nærøydalen here. The road goes through tunnels; the old hotel sits on the edge above.' },
  { n: 'Jordalsnuten', lat: 60.853, lon: 6.745, m: 'bus', r: 3, t: 'Rounded dome of rock standing over Nærøydalen.' },
  // Nærøyfjord and Aurlandsfjord
  { n: 'Bakka', lat: 60.9173, lon: 6.8703, m: 'boat', r: 2, t: 'Small white church. The fjord is at its narrowest here, about 250 m.' },
  { n: 'Styvi', lat: 60.9427, lon: 6.9349, m: 'boat', r: 2, t: 'Old farm on the shore, on the former postal road along the fjord.' },
  { n: 'Beitelen', lat: 61.03, lon: 7.0, m: 'boat', r: 3, t: 'The headland where the Nærøyfjord meets the Aurlandsfjord.' },
  { n: 'Undredal', lat: 60.9516, lon: 7.1046, m: 'boat', r: 2.5, t: 'Goat-cheese village with a tiny stave church.' },
  { n: 'Aurlandsvangen', lat: 60.905, lon: 7.19, m: 'boat', r: 3, t: 'The main village on the Aurlandsfjord.' },
  // Coastal ship, Bergen – Trondheim
  { n: 'Askøybrua', lat: 60.3962, lon: 5.2146, m: 'ship', r: 2.5, t: 'Suspension bridge, 1,057 m long with an 850 m main span and 62 m clearance, opened 1992. We sail under it about 20 minutes after leaving.', w: 'Lit at night; the city lights fall astern.', on: true },
  { n: 'Hjeltefjorden', lat: 60.6, lon: 4.93, m: 'ship', r: 2.5, t: 'Sheltered fjord between Øygarden and Askøy, the old sailing route towards Shetland.', w: 'Scattered shore lights; the Sture and Kollsnes terminals glow to port.', on: true },
  { n: 'Hellisøy lighthouse (Fedje)', lat: 60.7522, lon: 4.7108, m: 'ship', r: 9.5, t: 'Cast-iron tower of 32 m, red with white bands, lit in 1855 on an islet off Fedje.', w: 'Its beam and the lights of Fedje village can be seen.' },
  { n: 'Sognesjøen', lat: 60.97, lon: 4.78, m: 'ship', r: 14, t: 'The mouth of the Sognefjord, open to the North Sea: about an hour where the ship can move, from Fedje to Solund.', w: 'Dark, with Holmengrå light to port.', sea: true },
  { n: 'Ytre Steinsund', lat: 61.05, lon: 4.75, m: 'ship', r: 2.5, t: 'Narrow, winding strait between Ytre Sula and Steinsundøyna, the usual passage north from Sognesjøen.', w: 'Channel markers close on both sides.', on: true },
  { n: 'Alden', lat: 61.3256, lon: 4.7623, m: 'ship', r: 6.3, t: 'Steep island of 481 m known as Norskehesten, the Norwegian Horse: a seamark seen far out at sea.', w: 'A dark shape at most.' },
  { n: 'Kinn', lat: 61.5664, lon: 4.7576, m: 'ship', r: 17.5, t: 'Island with a 12th-century stone church and the cleft peak Kinnaklova, well west of the approach to Florø.', w: 'Not visible at night.' },
  { n: 'Stabben lighthouse', lat: 61.6008, lon: 4.9553, m: 'ship', r: 3.1, t: 'Lighthouse from 1867 that fills a tiny skerry west of Florø; its base is shaped like a bow against the sea.', w: 'Its light, then the lights of Florø.' },
  { n: 'Hornelen', lat: 61.8557, lon: 5.2468, m: 'ship', r: 3.9, t: 'Sea cliff of 860 m on Bremangerlandet, said to be the highest in Europe, rising straight from Frøysjøen.', w: 'A black wall against the sky.' },
  { n: 'Måløybrua', lat: 61.9292, lon: 5.1225, m: 'ship', r: 2.5, t: 'Bridge over Ulvesundet, 1,224 m long with 42 m clearance, opened 1973. We pass under it right after leaving Måløy.', w: 'Lit, with the town lights around it.', on: true },
  { n: 'Kråkenes lighthouse', lat: 62.0348, lon: 4.9861, m: 'ship', r: 14.3, t: 'Lighthouse from 1906 on a cliff on north-west Vågsøy, known for its storms.', w: 'The beam may be seen from Sildegapet.' },
  { n: 'Selja monastery', lat: 62.0511, lon: 5.2969, m: 'ship', r: 14.3, t: 'Ruins of a Benedictine abbey from about 1100 on the island of Selja, the shrine of St Sunniva.', w: 'Not visible at night; Selje village lights beyond.' },
  { n: 'Stad', lat: 62.1865, lon: 5.1266, m: 'ship', r: 14, t: 'Open sea around the Stad headland (497 m), with no islands for shelter: the most exposed stretch of this coast. A ship tunnel through it is planned.', w: 'Few lights. Expect movement.', sea: true },
  { n: 'Herøybrua', lat: 62.3194, lon: 5.7208, m: 'ship', r: 2.5, t: 'Bridge of 544 m between Gurskøya and Leinøya with 32 m clearance, opened 1976. We pass under it just before Torvik.', w: 'Lit, with the lights around Fosnavåg.', on: true },
  { n: 'Runde', lat: 62.413, lon: 5.5868, m: 'ship', r: 15.9, t: 'Bird island with more than 500,000 seabirds in summer; none in December. The lighthouse is on the far side.', w: 'A silhouette at dawn.' },
  { n: 'Breisundet', lat: 62.44, lon: 5.93, m: 'ship', r: 14, t: 'Wide sound open to the ocean between Hareidlandet and Godøya, with the Sunnmøre Alps inland.', w: 'The first daylight of the voyage, around 09:00.', sea: true },
  { n: 'Alnes lighthouse', lat: 62.4899, lon: 5.9672, m: 'ship', r: 7.9, t: 'Lighthouse on the north shore of Godøya, the present tower from 1876, largely hidden behind Storhornet (497 m).' },
  { n: 'Ålesund and Aksla', lat: 62.4747, lon: 6.164, m: 'ship', r: 3.1, t: 'Town rebuilt in Art Nouveau style after the fire of 23 January 1904. The Fjellstua viewpoint on Aksla is 418 steps up.', w: 'Arrival in daylight; the town is lit when we sail in the evening.' },
  { n: 'Lepsøyrevet lighthouse', lat: 62.5895, lon: 6.2643, m: 'ship', r: 2.0, t: 'Light from 1879 on a shallow reef with a dredged channel, on the way into Harøyfjorden and Midfjorden.', w: 'The light and channel markers pass close by.' },
  { n: 'Molde', lat: 62.7332, lon: 7.1439, m: 'ship', r: 2.3, t: 'The sail-shaped Scandic Seilet hotel (82 m, 2002) stands by the quay. The Romsdal panorama of 222 peaks lies across the fjord to the south.', w: 'Hotel and town are lit; the peaks cannot be seen.' },
  { n: 'Bjørnsund lighthouse', lat: 62.8956, lon: 6.8158, m: 'ship', r: 4.7, t: 'Lighthouse from 1871 on a former fishing-village island group at the south-west end of Hustadvika.', w: 'Its light.' },
  { n: 'Bud', lat: 62.9072, lon: 6.914, m: 'ship', r: 6.3, t: 'Fishing village that was an important trading place in the 1500s, with a coastal fort from the Second World War. The last shelter before Hustadvika.', w: 'Village lights.' },
  { n: 'Hustadvika', lat: 62.97, lon: 7.03, m: 'ship', r: 14, t: 'About 10 nautical miles of shallow, open coast with no skerries for shelter. The cruise ship Viking Sky lost power here in 2019.', w: 'Marker lights only. Expect movement.', sea: true },
  { n: 'Kvitholmen lighthouse', lat: 63.0243, lon: 7.2421, m: 'ship', r: 4.7, t: 'Light station from 1842 at the north-east end of Hustadvika; the old stone tower was replaced by a smaller light.', w: 'Its light.' },
  { n: 'Grip lighthouse', lat: 63.2336, lon: 7.6092, m: 'ship', r: 22.3, t: 'Lighthouse of 44 m built 1885–88 beside the abandoned fishing village of Grip, about 14 km offshore.', w: 'The beam can be seen in clear weather.' },
  { n: 'Stavnes lighthouse', lat: 63.1144, lon: 7.6631, m: 'ship', r: 3.1, t: 'Lighthouse on Averøya at the west entrance to Kristiansund, a town built on four islands around its harbour.', w: 'Its light, then the town lights.' },
  { n: 'Tyrhaug lighthouse', lat: 63.3104, lon: 8.2268, m: 'ship', r: 3.9, t: 'White wooden lighthouse east of Edøya, with Smøla to port and Tustna to starboard. The sheltered Trondheimsleia starts here.', w: 'Its light.' },
  { n: 'Hitra tunnel', lat: 63.501, lon: 9.0974, m: 'ship', r: 2.5, t: 'We sail over a road tunnel of 5,645 m that runs 264 m below sea level to the island of Hitra, on the port side.', w: 'Terningen light just to the west.', on: true },
  { n: 'Agdenes lighthouse', lat: 63.6472, lon: 9.7561, m: 'ship', r: 4.7, t: 'Light station from 1804 at the mouth of the Trondheimsfjord, where the ship turns south-east into the fjord.', w: 'Its light.' },
  { n: 'Brekstad', lat: 63.6869, lon: 9.6654, m: 'ship', r: 7.9, t: 'Small town on the flat Ørland peninsula, with the Ørland air base and Austrått manor nearby.', w: 'Town and airfield lights.' },
  { n: 'Hysnes fort', lat: 63.6306, lon: 9.8192, m: 'ship', r: 4.7, t: 'Coastal fort on the north shore guarding the fjord entrance, closed in 1998 and now a museum.', w: 'The lights of Hasselvika.' },
  { n: 'Munkholmen', lat: 63.4515, lon: 10.3825, m: 'ship', r: 2.6, t: 'Islet with a monastery from about 1100, a fort from 1658 and a former state prison, just off Trondheim harbour.', w: 'Seen in the dawn light, with the city ahead.' },
]

/** The moment a journey is at fraction f of its line, from its timetable. */
export function timeAtF(j, f) {
  const s = j.stops
  for (let i = 1; i < s.length; i++) if (Math.abs(s[i].f - f) < 0.0015) return s[i].arrMs + (j.delayMs || 0) // at a stop: when we arrive
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i], b = s[i + 1]
    if (f <= b.f || i === s.length - 2) {
      const span = b.f - a.f
      const k = span > 0 ? Math.max(0, Math.min(1, (f - a.f) / span)) : 0
      return a.depMs + k * (b.arrMs - a.depMs) + (j.delayMs || 0)
    }
  }
  return j.s
}

const short = n => String(n || '').replace(/\s+(stasjon|S)$/i, '')
/** Which two timetable stops a point of the line lies between: 'A – B', or 'at A' at a stop. */
export function betweenStops(j, f) {
  const s = j.stops
  for (let i = 0; i < s.length; i++) if (Math.abs(s[i].f - f) < 0.0015) return `at ${short(s[i].name)}`
  for (let i = 0; i < s.length - 1; i++) if (f >= s[i].f && f <= s[i + 1].f) return `${short(s[i].name)} – ${short(s[i + 1].name)}`
  return ''
}

const hlCache = new WeakMap()
/** Landmarks along one journey, in the order they are passed. */
export function highlights(model, j) {
  if (!j || j.type !== 'transport' || j.s === null || !j.stops) return []
  const hit = hlCache.get(j)
  if (hit) return hit
  const route = model.routes.get(j.route)
  const out = []
  if (route && route.line.len) {
    const [[w, s], [e, n]] = route.line.bounds()
    for (const p of SIGHTS) {
      if (p.m !== j.mode && !(p.m === 'boat' && j.mode === 'ship') && !(p.m === 'ship' && j.mode === 'boat')) continue
      if (p.short && route.line.len > 40000) continue
      if (p.lon < w - 0.4 || p.lon > e + 0.4 || p.lat < s - 0.2 || p.lat > n + 0.2) continue
      const f = route.line.project(p.lon, p.lat)
      const at = route.line.pointAt(f)
      const km = haversine([at.lon, at.lat], [p.lon, p.lat]) / 1000
      if (km > p.r) continue
      let side = null
      if (!p.on && !p.sea && !p.ns && km > 0.25) {
        const ahead = route.line.pointAt(Math.min(1, f + 400 / route.line.len)), behind = route.line.pointAt(Math.max(0, f - 400 / route.line.len))
        const diff = ((bearing([at.lon, at.lat], [p.lon, p.lat]) - bearing([behind.lon, behind.lat], [ahead.lon, ahead.lat]) + 540) % 360) - 180
        side = Math.abs(diff) < 25 ? 'ahead' : Math.abs(diff) > 155 ? 'behind' : diff > 0 ? 'right' : 'left'
      }
      const ms = timeAtF(j, f)
      out.push({ name: p.n, text: p.t, note: p.w || '', side, on: !!p.on, sea: !!p.sea, f, ms, km, lat: p.lat, lon: p.lon, between: betweenStops(j, f), light: lightOf(sunAlt(ms, at.lat, at.lon)) })
    }
    out.sort((a, b) => a.ms - b.ms)
  }
  hlCache.set(j, out)
  return out
}

/** The next landmark ahead of T on a journey (within `aheadMin`), or the one being passed now. */
export function nextHighlight(model, j, T, aheadMin = 45) {
  const list = highlights(model, j)
  return list.find(h => h.ms >= T - 3 * 60000 && h.ms <= T + aheadMin * 60000) || null
}

const jlCache = new WeakMap()
/** How a journey sits against daylight: segments of 'day' | 'twilight' | 'dark' and a short sentence. */
export function journeyLight(model, j) {
  if (!j || j.s === null || !j.stops) return null
  const hit = jlCache.get(j)
  if (hit) return hit
  const step = Math.max(2, Math.round((j.e - j.s) / 60000 / 240)) * 60000
  const segs = []
  let dayMs = 0, twiMs = 0
  for (let t = j.s; t < j.e; t += step) {
    const p = journeyAt(model, j, t).pos
    if (!p) return null
    const l = lightOf(sunAlt(t, p.lat, p.lon))
    const end = Math.min(j.e, t + step)
    if (l === 'day') dayMs += end - t; else if (l === 'twilight') twiMs += end - t
    const last = segs[segs.length - 1]
    if (last && last.light === l) last.e = end
    else segs.push({ light: l, s: t, e: end })
  }
  const total = j.e - j.s
  const out = { segs, total, dayMs, twiMs, dayPct: dayMs / total, kind: dayMs === 0 && twiMs === 0 ? 'dark' : dayMs >= total * 0.98 ? 'day' : 'mixed' }
  jlCache.set(j, out)
  return out
}

/** The name of the timetable stop nearest in time to a moment of the journey. */
export function nearStop(j, ms) {
  let best = null
  for (const s of j.stops) { const t = Math.abs((s.arrMs || s.depMs) - ms); if (!best || t < best.t) best = { t, s } }
  return best ? best.s.name : ''
}
