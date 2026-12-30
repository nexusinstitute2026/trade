import {
  analyzeRuleDeterministic,
  buildSavedTradingRule,
  parseCsvRules,
  type ParsedTradingRule,
  type SavedTradingRule,
} from "./RuleAnalyzer";

export const CSV_RULE_PRESET_RAW = `market,contract,rule,days1-60 trades,days1-60 win%,days61-90 trades,days61-90 win%,days61-90 P&L ($1)
1HZ100V,Over0,d0==d[-3] & 0s in 30t zero & hourUTC=8,1077,93.41,531,90.77,-5.62
1HZ100V,Over1,d[-5]=7 & (d0+d1)%10=2 & hourUTC=22,2140,83.93,1020,78.33,-37.23
1HZ100V,Over2,d0==d[-3] & 8s in 30t zero & hourUTC=23,1009,75.52,541,70.06,-10.4
1HZ100V,Over3,3s in 1000t high & 7s in 100t high & hourUTC=2,1578,65.53,460,57.17,-31.31
1HZ100V,Under9,9s in 30t zero & (d0+d1)%10=8 & hourUTC=18,1129,93.27,525,89.52,-12.7
1HZ100V,Under8,d[-1]=6 & d[-2]=6 & 6s in 100t low,1339,84.54,667,79.46,-15.1
1HZ100V,Under7,3s in 100t low & 4s in 30t zero & 8s in 100t low,1512,75.0,721,72.95,15.4
1HZ100V,Under6,d[-1]=0 & 0s in 1000t high & hourUTC=12,1689,65.6,1775,60.17,-34.16
1HZ10V,Over0,2s in 1000t low & 3s in 1000t low & hourUTC=8,1204,93.27,737,88.87,-23.05
1HZ10V,Over1,d0==d[-4] & 6s in 30t zero & hourUTC=7,1028,85.21,483,81.16,-0.84
1HZ10V,Over2,6s in 1000t high & 9s in 100t high & hourUTC=16,2175,74.8,1250,68.16,-57.2
1HZ10V,Over3,d[-5]=3 & 2s in 100t low & hourUTC=20,2765,64.48,1226,62.56,24.21
1HZ10V,Under9,d[-3]=9 & 0s in 30t zero & hourUTC=1,1042,93.47,497,90.95,-4.32
1HZ10V,Under8,d[-2]=9 & d[-5]=8 & hourUTC=11,2143,83.81,1117,78.87,-33.37
1HZ10V,Under7,d[-0]=8 & d[-4]=6 & hourUTC=21,2102,74.45,1049,70.45,-14.4
1HZ10V,Under6,d[-3]=2 & 6s in 30t zero & hourUTC=9,1037,66.15,498,59.64,-13.89
1HZ15V,Over0,d[-2]=1 & 7s in 30t zero & hourUTC=6,1111,93.61,532,90.04,-9.89
1HZ15V,Over1,0s in 1000t low & 9s in 100t low & hourUTC=10,2021,83.87,1287,81.04,-4.11
1HZ15V,Over2,d[-0]=2 & 1s in 30t zero & hourUTC=8,1046,76.0,575,69.57,-15.0
1HZ15V,Over3,d[-2]=9 & 9s in 100t low & hourUTC=8,1445,65.61,540,59.81,-13.51
1HZ15V,Under9,d[-4]=5 & 4s in 30t zero & hourUTC=17,1037,93.54,541,88.91,-16.71
1HZ15V,Under8,d[-1]=8 & 0s in 30t zero & hourUTC=6,1044,84.67,444,79.73,-8.58
1HZ15V,Under7,d[-1]=8 & 0s in 30t zero & hourUTC=6,1044,76.25,444,70.27,-7.2
1HZ15V,Under6,d[-1]=8 & 0s in 30t zero & hourUTC=6,1044,66.76,444,59.46,-13.68
1HZ25V,Over0,1s in 1000t high & 9s in 100t high & hourUTC=18,1725,92.99,1492,92.23,7.84
1HZ25V,Over1,d[-2]=8 & 7s in 30t zero & hourUTC=10,1051,85.25,525,79.43,-12.09
1HZ25V,Over2,d[-1]=1 & 0s in 100t high & hourUTC=15,2339,74.13,1223,71.63,3.4
1HZ25V,Over3,d[-3]=2 & 6s in 30t zero & hourUTC=9,1036,66.02,483,58.18,-24.97
1HZ25V,Under9,d[-4]=7 & 5s in 30t zero & hourUTC=21,1032,93.6,423,89.6,-9.89
1HZ25V,Under8,d[-4]=1 & (d0+d1)%10=6 & hourUTC=20,2144,84.28,1112,79.23,-28.37
1HZ25V,Under7,d[-0]=3 & d[-3]=3 & 6s in 30t zero,2638,74.11,1331,71.9,8.8
1HZ25V,Under6,d[-2]=8 & 1s in 30t zero & hourUTC=2,1010,66.34,465,60.65,-5.34
1HZ30V,Over0,2s in 30t zero & (d0+d1)%10=4 & hourUTC=3,1040,93.46,534,90.26,-8.62
1HZ30V,Over1,d[-1]=0 & 5s in 1000t high & 9s in 1000t high,3218,83.41,1730,80.87,-9.23
1HZ30V,Over2,d[-3]=9 & 6s in 100t low & hourUTC=21,2734,74.14,1336,71.33,-1.8
1HZ30V,Over3,d[-3]=9 & 3s in 30t zero & hourUTC=17,1067,66.54,499,63.13,14.45
1HZ30V,Under9,1s in 1000t low & (d0+d1)%10=9 & hourUTC=7,1772,93.12,866,89.61,-20.16
1HZ30V,Under8,d[-2]=0 & 9s in 30t zero & hourUTC=4,1010,84.46,503,77.73,-22.07
1HZ30V,Under7,5s in 1000t high & (d0+d1)%10=3 & hourUTC=3,1719,74.58,1270,67.48,-70.2
1HZ30V,Under6,1s in 1000t high & 2s in 30t zero & hourUTC=21,1130,65.49,356,64.33,17.27
1HZ50V,Over0,d[-5]=8 & 6s in 30t zero & hourUTC=18,1054,93.64,538,89.96,-10.44
1HZ50V,Over1,d[-1]=9 & 8s in 30t zero & hourUTC=6,1082,84.94,499,80.76,-3.31
1HZ50V,Over2,0s in 30t zero & 2s in 100t high & hourUTC=23,1224,75.74,684,69.74,-16.2
1HZ50V,Over3,d[-4]=9 & 9s in 100t high & hourUTC=23,3913,63.89,2021,60.22,-37.29
1HZ50V,Under9,4s in 30t high & 4s in 100t low & hourUTC=23,1012,93.28,275,91.64,-0.32
1HZ50V,Under8,1s in 100t high & 1s in 1000t low & (d0+d1)%10=7,1471,84.02,795,81.01,-2.88
1HZ50V,Under7,d[-3]=5 & d[-5]=5 & hourUTC=2,2191,74.49,1102,69.33,-32.4
1HZ50V,Under6,1s in 1000t high & 4s in 100t low & hourUTC=6,1727,65.2,1696,60.32,-28.51
1HZ75V,Over0,d[-4]=1 & 3s in 30t zero & hourUTC=14,1016,93.41,525,89.14,-14.88
1HZ75V,Over1,d[-1]=7 & d[-2]=7 & 7s in 100t low,1392,84.63,736,78.94,-21.37
1HZ75V,Over2,d[-5]=0 & 3s in 30t zero & hourUTC=4,1002,75.85,537,69.09,-17.6
1HZ75V,Over3,d[-1]=4 & d[-4]=1 & hourUTC=3,2184,64.33,1077,59.98,-24.02
1HZ75V,Under9,d[-5]=8 & 1s in 30t zero & hourUTC=4,1030,93.4,527,91.27,-2.71
1HZ75V,Under8,d[-0]=5 & d[-3]=8 & hourUTC=17,2136,84.22,1080,78.52,-36.96
1HZ75V,Under7,d[-1]=4 & d[-2]=2 & hourUTC=10,2152,74.21,1092,69.96,-22.4
1HZ75V,Under6,d[-0]=0 & 9s in 30t zero & hourUTC=13,1049,66.25,475,57.89,-26.75
1HZ90V,Over0,d[-0]=8 & d[-4]=9 & hourUTC=15,2186,93.0,1073,91.71,-0.44
1HZ90V,Over1,d[-1]=0 & d[-4]=1 & hourUTC=13,2068,83.61,1119,79.36,-26.76
1HZ90V,Over2,d[-4]=6 & 0s in 1000t high & 2s in 1000t high,3328,73.68,1824,68.7,-69.8
1HZ90V,Over3,d[-0]=2 & 8s in 30t zero & hourUTC=20,1053,66.57,576,58.51,-26.69
1HZ90V,Under9,d[-1]=4 & 9s in 1000t high & hourUTC=4,1653,93.22,1138,90.16,-19.66
1HZ90V,Under8,0s in 1000t high & 4s in 30t zero & hourUTC=7,1110,84.95,523,82.79,9.59
1HZ90V,Under7,d[-1]=8 & 6s in 1000t low & hourUTC=3,1852,74.68,1229,70.06,-23.6
1HZ90V,Under6,d[-0]=2 & 1s in 100t high & hourUTC=3,2758,64.07,1131,59.68,-30.75
JD10,Over0,0s in 30t zero & 4s in 100t low & 5s in 1000t low,2748,92.98,541,91.13,-3.63
JD10,Over1,d[-5]=7 & 7s in 1000t high & hourUTC=1,1459,84.58,1254,81.5,3.06
JD10,Over2,d[-4]=0 & 2s in 30t zero & hourUTC=9,1040,76.06,592,68.92,-20.8
JD10,Over3,0s in 1000t low & 6s in 100t low & 7s in 30t zero,2158,65.8,890,63.71,34.21
JD10,Under9,3s in 30t zero & (d0+d1)%10=7 & hourUTC=15,1114,93.63,419,87.11,-21.15
JD10,Under8,d0==d[-4] & 4s in 1000t low & hourUTC=14,1789,83.79,940,79.57,-19.96
JD10,Under7,d0==d[-4] & 2s in 1000t low & 4s in 1000t low,1818,74.75,1602,69.85,-35.4
JD10,Under6,0s in 1000t high & 5s in 1000t high & second 30-39,55558,62.1,2451,61.24,-4.37
JD25,Over0,d[-3]=5 & 2s in 1000t low & hourUTC=11,1342,93.44,945,89.84,-19.59
JD25,Over1,d[-0]=1 & 6s in 100t high & hourUTC=22,2239,83.83,1257,79.95,-20.85
JD25,Over2,2s in 1000t low & (d0+d1)%10=5 & hourUTC=5,1365,74.87,897,69.79,-20.6
JD25,Over3,d[-0]=1 & 6s in 100t high & hourUTC=22,2239,64.31,1257,59.75,-32.87
JD25,Under9,d0==d[-1] & 9s in 30t zero & hourUTC=22,1185,93.42,517,90.14,-9.06
JD25,Under8,4s in 1000t low & 9s in 1000t high & hourUTC=12,1638,83.88,1482,80.63,-12.15
JD25,Under7,d[-3]=4 & 9s in 1000t high & hourUTC=3,1482,74.83,1724,69.9,-37.0
JD25,Under6,d[-2]=0 & d[-5]=8 & 1s in 100t low,8427,63.17,3451,61.55,11.12
JD50,Over0,5s in 30t zero & 5s in 1000t low & hourUTC=22,1428,93.21,998,90.58,-12.64
JD50,Over1,1s in 30t zero & 6s in 30t zero & second 0-9,1034,84.62,522,77.97,-21.39
JD50,Over2,4s in 100t high & 5s in 30t zero & hourUTC=0,1591,74.42,828,69.93,-17.4
JD50,Over3,d[-1]=2 & 7s in 30t zero & hourUTC=19,1166,66.38,475,61.05,-2.3
JD50,Under9,d[-2]=5 & 6s in 30t zero & 7s in 1000t high,1322,93.65,1178,90.49,-16.06
JD50,Under8,d[-5]=1 & 4s in 30t zero & hourUTC=20,1071,84.69,580,78.62,-19.12
JD50,Under7,d[-0]=1 & 3s in 30t zero & hourUTC=15,1221,75.76,490,71.84,2.8
JD50,Under6,d[-2]=4 & 1s in 30t zero & 4s in 100t low,1299,66.51,604,56.95,-43.28
JD75,Over0,d[-4] even & 1s in 30t zero & 1s in 100t high,1040,93.56,565,91.68,-0.38
JD75,Over1,d[-1]=0 & d[-4]=3 & hourUTC=11,2045,84.35,1063,81.84,7.1
JD75,Over2,d[-1]=0 & d[-4]=3 & hourUTC=11,2045,74.91,1063,70.37,-15.8
JD75,Over3,2s in 100t low & 2s in 1000t high & 6s in 1000t high,1984,65.12,675,58.22,-34.41
JD75,Under9,4s in 30t zero & 6s in 1000t low & hourUTC=22,1287,94.02,296,88.85,-9.33
JD75,Under8,4s in 30t zero & 6s in 1000t low & hourUTC=22,1287,84.77,296,79.73,-5.72
JD75,Under7,d[-0]=9 & 5s in 1000t high & hourUTC=22,4005,73.96,799,70.09,-15.0
JD75,Under6,6s in 1000t low & 9s in 30t zero & hourUTC=7,1315,65.78,363,58.68,-15.81
RDBEAR,Over0,d[-0]=3 & 8s in 100t low & hourUTC=2,1158,93.26,678,90.56,-8.74
RDBEAR,Over1,d[-4]=9 & d0==d[-1] & hourUTC=14,1058,85.35,540,79.26,-13.56
RDBEAR,Over2,d[-4]=9 & d[-5]=3 & hourUTC=15,1016,75.79,532,65.98,-40.6
RDBEAR,Over3,d[-2]=9 & d[-5]=4 & 4s in 1000t high,2742,65.1,1407,60.27,-24.76
RDBEAR,Under9,d[-5]=9 & d0==d[-5] & hourUTC=5,1025,93.85,529,90.36,-7.98
RDBEAR,Under8,5s in 100t high & (d0+d1)%10=7 & hourUTC=10,1217,85.21,769,79.97,-12.55
RDBEAR,Under7,d[-4]=1 & 4s in 30t zero & 9s in 1000t low,1109,76.1,498,73.69,15.8
RDBEAR,Under6,d[-4]=1 & 0s in 30t zero & 6s in 100t low,1314,66.13,595,61.01,-3.31
RDBULL,Over0,d[-2]=2 & 6s in 100t high & hourUTC=14,1415,93.36,640,90.47,-8.89
RDBULL,Over1,d[-3]=3 & d0==d[-1] & 2s in 1000t low,2443,84.2,1142,78.72,-36.23
RDBULL,Over2,d[-3]=1 & 0s in 100t low & 4s in 30t zero,1333,76.52,652,68.71,-24.8
RDBULL,Over3,d[-3]=1 & 0s in 100t low & 4s in 30t zero,1333,66.32,652,59.82,-16.3
RDBULL,Under9,d[-3]=9 & d[-5]=5 & 2s in 30t zero,1356,93.44,641,90.02,-12.07
RDBULL,Under8,d[-3]=2 & 1s in 1000t high & hourUTC=20,1341,84.86,613,78.63,-20.14
RDBULL,Under7,d[-1]=3 & d[-4]=6 & hourUTC=16,1101,75.66,563,69.09,-18.4
RDBULL,Under6,d[-2]=7 & 6s in 100t high & hourUTC=6,1256,66.24,727,60.11,-14.69
R_10,Over0,d[-2]=1 & 2s in 1000t low & hourUTC=9,1007,93.84,487,90.55,-6.31
R_10,Over1,d0==d[-3] & (d0+d1)%10=8 & hourUTC=12,1069,85.59,521,79.27,-13.01
R_10,Over2,d[-2]=4 & 1s in 1000t high & 2s in 30t zero,1180,76.02,618,69.26,-18.8
R_10,Over3,d[-2]=4 & 1s in 1000t high & 2s in 30t zero,1180,66.27,618,60.03,-13.27
R_10,Under9,d[-2]=6 & d[-3]=6 & hourUTC=0,1108,93.68,539,90.35,-8.17
R_10,Under8,d[-2]=1 & d[-5]=8 & d0==d[-3],2605,83.76,1288,79.27,-32.17
R_10,Under7,d[-3]=6 & d[-4]=0 & hourUTC=0,1155,76.02,540,66.3,-38.8
R_10,Under6,d[-0]=3 & 1s in 1000t high & 6s in 30t zero,1207,66.69,564,61.35,-0.02
R_100,Over0,d[-0]=3 & d[-3]=1 & hourUTC=2,1074,93.58,528,89.2,-14.61
R_100,Over1,4s in 100t low & 5s in 1000t high & hourUTC=11,1119,85.08,1037,80.62,-8.72
R_100,Over2,d[-2]=7 & (d0+d1)%10=8 & hourUTC=7,1139,75.77,549,72.86,11.0
R_100,Over3,d[-1]=7 & 8s in 1000t high & hourUTC=19,1042,66.79,325,58.77,-13.67
R_100,Under9,d[-2]=9 & 1s in 1000t low & 5s in 30t zero,1011,93.57,590,90.0,-11.21
R_100,Under8,d0==d[-3] & 5s in 30t zero & 7s in 100t low,1249,85.67,530,80.38,-6.02
R_100,Under7,d0==d[-3] & 5s in 30t zero & 7s in 100t low,1249,76.7,530,70.19,-9.2
R_100,Under6,d[-1]=5 & 8s in 1000t low & hourUTC=14,1040,67.12,785,62.17,10.44
R_25,Over0,d[-4]=6 & d[-5]=8 & hourUTC=11,1019,93.72,533,90.99,-4.35
R_25,Over1,1s in 1000t high & 9s in 1000t low & (d0+d1)%10=5,3194,83.44,1013,81.44,1.75
R_25,Over2,d[-5]=9 & 8s in 100t low & hourUTC=4,1328,75.23,691,70.77,-6.4
R_25,Over3,d[-2]=8 & d[-4]=1 & hourUTC=19,1085,66.45,526,63.69,20.05
R_25,Under9,d[-5]=8 & d0==d[-4] & hourUTC=14,1041,94.14,550,91.82,0.45
R_25,Under8,d[-0]=7 & d[-5]=5 & hourUTC=1,1038,85.65,584,77.91,-24.35
R_25,Under7,d[-1]=3 & d[-2]=5 & 9s in 30t zero,1436,75.49,692,69.36,-20.0
R_25,Under6,d[-1]=3 & d[-2]=5 & 9s in 30t zero,1436,65.81,692,59.1,-25.33
R_50,Over0,d[-0]=1 & d[-1]=2 & hourUTC=8,1082,93.72,529,90.93,-4.71
R_50,Over1,d[-2]=4 & 3s in 30t zero & 7s in 1000t low,1146,85.25,537,80.82,-3.18
R_50,Over2,d[-4]=4 & d[-5]=2 & 7s in 30t zero,1323,75.51,684,68.13,-31.6
R_50,Over3,d[-4]=2 & 9s in 100t high & hourUTC=0,1273,65.75,661,59.61,-18.78
R_50,Under9,d[-1]=7 & (d0+d1)%10=1 & hourUTC=0,1064,93.89,533,90.43,-7.62
R_50,Under8,d[-0]=5 & d[-5]=4 & hourUTC=23,1052,85.27,526,80.99,-2.02
R_50,Under7,d[-3]=0 & 5s in 1000t high & 7s in 100t low,1239,75.54,627,67.15,-37.6
R_50,Under6,0s in 30t zero & 2s in 100t low & 7s in 100t high,1959,65.34,976,57.07,-68.09
R_75,Over0,d[-1] even & 8s in 30t zero & hourUTC=3,2065,93.12,945,89.74,-20.68
R_75,Over1,d[-4]=8 & d[-5]=8 & hourUTC=21,1052,85.55,544,81.99,4.58
R_75,Over2,d[-0]=2 & 0s in 1000t low & 8s in 30t zero,1003,77.57,548,70.44,-7.6
R_75,Over3,d0==d[-2] & 0s in 1000t low & 8s in 30t zero,1003,67.5,548,59.67,-14.99
R_75,Under9,d[-2]=0 & d[-4]=1 & hourUTC=16,1022,93.74,536,87.69,-23.7
R_75,Under8,4s in 100t high & 5s in 1000t low & hourUTC=21,1565,84.35,457,80.53,-4.36
R_75,Under7,d[-2]=7 & 3s in 30t zero & (d0+d1)%10=9,1194,75.71,583,68.44,-24.4
R_75,Under6,d[-0]=2 & 0s in 100t high & hourUTC=14,1070,65.89,702,60.97,-4.36`;

export function getPresetParsedRules(): ParsedTradingRule[] {
  return parseCsvRules(CSV_RULE_PRESET_RAW);
}

export function getPresetSavedRules(nowIso = "2026-12-30T00:00:00.000Z"): SavedTradingRule[] {
  return getPresetParsedRules().map((parsed) =>
    buildSavedTradingRule({
      parsed,
      analysis: analyzeRuleDeterministic(parsed),
      active: false,
      source: "csv_preset",
      nowIso,
    })
  );
}
