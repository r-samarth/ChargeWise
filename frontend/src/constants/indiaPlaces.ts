import {
  SOUTH_INDIA_PLACES,
  type CorridorPreset,
} from "./southIndiaPlaces";

export type { CorridorPreset };

export interface IndiaPlace {
  name: string;
  district: string;
  state: string;
  lat: number;
  lon: number;
}

const place = (
  name: string,
  district: string,
  state: string,
  lat: number,
  lon: number
): IndiaPlace => ({ name, district, state, lat, lon });

/**
 * Major cities / EV-corridor towns outside the South-India catalog.
 * Coordinates are city-centre values (WGS84), accurate enough for
 * trip-planner origin/destination presets; users can refine exact
 * coordinates in the planner UI.
 */
export const REST_OF_INDIA_PLACES: IndiaPlace[] = [
  // Delhi NCR & Haryana
  place("Delhi", "New Delhi", "Delhi", 28.6139, 77.209),
  place("Gurugram", "Gurugram", "Haryana", 28.4595, 77.0266),
  place("Faridabad", "Faridabad", "Haryana", 28.4089, 77.3178),
  place("Karnal", "Karnal", "Haryana", 29.6857, 76.9905),
  place("Ambala", "Ambala", "Haryana", 30.3782, 76.7767),
  place("Panipat", "Panipat", "Haryana", 29.3909, 76.9635),
  place("Rohtak", "Rohtak", "Haryana", 28.8955, 76.6066),
  place("Hisar", "Hisar", "Haryana", 29.1492, 75.7217),
  // Uttar Pradesh
  place("Noida", "Gautam Buddha Nagar", "Uttar Pradesh", 28.5355, 77.391),
  place("Ghaziabad", "Ghaziabad", "Uttar Pradesh", 28.6692, 77.4538),
  place("Meerut", "Meerut", "Uttar Pradesh", 28.9845, 77.7064),
  place("Agra", "Agra", "Uttar Pradesh", 27.1767, 78.0081),
  place("Mathura", "Mathura", "Uttar Pradesh", 27.4924, 77.6737),
  place("Aligarh", "Aligarh", "Uttar Pradesh", 27.8824, 78.074),
  place("Lucknow", "Lucknow", "Uttar Pradesh", 26.8467, 80.9462),
  place("Kanpur", "Kanpur Nagar", "Uttar Pradesh", 26.4499, 80.3319),
  place("Prayagraj", "Prayagraj", "Uttar Pradesh", 25.4358, 81.8463),
  place("Varanasi", "Varanasi", "Uttar Pradesh", 25.3176, 82.9739),
  place("Ayodhya", "Ayodhya", "Uttar Pradesh", 26.7922, 82.1998),
  place("Gorakhpur", "Gorakhpur", "Uttar Pradesh", 26.7606, 83.3732),
  place("Bareilly", "Bareilly", "Uttar Pradesh", 28.367, 79.4304),
  place("Jhansi", "Jhansi", "Uttar Pradesh", 25.4484, 78.5685),
  // Rajasthan
  place("Jaipur", "Jaipur", "Rajasthan", 26.9124, 75.7873),
  place("Alwar", "Alwar", "Rajasthan", 27.553, 76.6346),
  place("Ajmer", "Ajmer", "Rajasthan", 26.4499, 74.6399),
  place("Kota", "Kota", "Rajasthan", 25.2138, 75.8648),
  place("Udaipur", "Udaipur", "Rajasthan", 24.5854, 73.7125),
  place("Mount Abu", "Sirohi", "Rajasthan", 24.5926, 72.7156),
  place("Jodhpur", "Jodhpur", "Rajasthan", 26.2389, 73.0243),
  place("Bikaner", "Bikaner", "Rajasthan", 28.0229, 73.3119),
  place("Jaisalmer", "Jaisalmer", "Rajasthan", 26.9154, 70.9083),
  // Punjab, Chandigarh, Himachal Pradesh, Uttarakhand
  place("Chandigarh", "Chandigarh", "Chandigarh", 30.7333, 76.7794),
  place("Mohali", "SAS Nagar", "Punjab", 30.7046, 76.7179),
  place("Ludhiana", "Ludhiana", "Punjab", 30.901, 75.8573),
  place("Jalandhar", "Jalandhar", "Punjab", 31.326, 75.5762),
  place("Amritsar", "Amritsar", "Punjab", 31.634, 74.8723),
  place("Patiala", "Patiala", "Punjab", 30.3398, 76.3869),
  place("Bathinda", "Bathinda", "Punjab", 30.211, 74.9455),
  place("Shimla", "Shimla", "Himachal Pradesh", 31.1048, 77.1734),
  place("Solan", "Solan", "Himachal Pradesh", 30.9045, 77.0967),
  place("Mandi", "Mandi", "Himachal Pradesh", 31.7087, 76.932),
  place("Manali", "Kullu", "Himachal Pradesh", 32.2396, 77.1887),
  place("Dharamshala", "Kangra", "Himachal Pradesh", 32.219, 76.3234),
  place("Una", "Una", "Himachal Pradesh", 31.4685, 76.2708),
  place("Dehradun", "Dehradun", "Uttarakhand", 30.3165, 78.0322),
  place("Mussoorie", "Dehradun", "Uttarakhand", 30.4598, 78.0644),
  place("Rishikesh", "Dehradun", "Uttarakhand", 30.0869, 78.2676),
  place("Haridwar", "Haridwar", "Uttarakhand", 29.9457, 78.1642),
  place("Haldwani", "Nainital", "Uttarakhand", 29.2183, 79.513),
  place("Nainital", "Nainital", "Uttarakhand", 29.3803, 79.4636),
  // Jammu & Kashmir and Ladakh
  place("Jammu", "Jammu", "Jammu and Kashmir", 32.7266, 74.857),
  place("Katra", "Reasi", "Jammu and Kashmir", 32.991, 74.9319),
  place("Udhampur", "Udhampur", "Jammu and Kashmir", 32.916, 75.1419),
  place("Srinagar", "Srinagar", "Jammu and Kashmir", 34.0837, 74.7973),
  place("Anantnag", "Anantnag", "Jammu and Kashmir", 33.7311, 75.1487),
  place("Baramulla", "Baramulla", "Jammu and Kashmir", 34.198, 74.3636),
  place("Leh", "Leh", "Ladakh", 34.1526, 77.5771),
  place("Kargil", "Kargil", "Ladakh", 34.5539, 76.1349),
  // Maharashtra and Goa
  place("Mumbai", "Mumbai", "Maharashtra", 19.076, 72.8777),
  place("Thane", "Thane", "Maharashtra", 19.2183, 72.9781),
  place("Navi Mumbai", "Thane", "Maharashtra", 19.033, 73.0297),
  place("Lonavala", "Pune", "Maharashtra", 18.7546, 73.4062),
  place("Pune", "Pune", "Maharashtra", 18.5204, 73.8567),
  place("Nashik", "Nashik", "Maharashtra", 19.9975, 73.7898),
  place("Chhatrapati Sambhajinagar", "Chhatrapati Sambhajinagar", "Maharashtra", 19.8762, 75.3433),
  place("Solapur", "Solapur", "Maharashtra", 17.6599, 75.9064),
  place("Kolhapur", "Kolhapur", "Maharashtra", 16.705, 74.2433),
  place("Amravati", "Amravati", "Maharashtra", 20.932, 77.7523),
  place("Nagpur", "Nagpur", "Maharashtra", 21.1458, 79.0882),
  place("Panaji", "North Goa", "Goa", 15.4909, 73.8278),
  place("Margao", "South Goa", "Goa", 15.2993, 73.9241),
  place("Vasco da Gama", "South Goa", "Goa", 15.3958, 73.8154),
  // Gujarat and Dadra and Nagar Haveli and Daman and Diu
  place("Ahmedabad", "Ahmedabad", "Gujarat", 23.0225, 72.5714),
  place("Gandhinagar", "Gandhinagar", "Gujarat", 23.2156, 72.6369),
  place("Anand", "Anand", "Gujarat", 22.5645, 72.9289),
  place("Vadodara", "Vadodara", "Gujarat", 22.3072, 73.1812),
  place("Bharuch", "Bharuch", "Gujarat", 21.7051, 72.9959),
  place("Surat", "Surat", "Gujarat", 21.1702, 72.8311),
  place("Vapi", "Valsad", "Gujarat", 20.3893, 72.9106),
  place("Rajkot", "Rajkot", "Gujarat", 22.3039, 70.8022),
  place("Jamnagar", "Jamnagar", "Gujarat", 22.4707, 70.0577),
  place("Junagadh", "Junagadh", "Gujarat", 21.5222, 70.4579),
  place("Bhavnagar", "Bhavnagar", "Gujarat", 21.7645, 72.1519),
  place("Silvassa", "Dadra and Nagar Haveli", "Dadra and Nagar Haveli and Daman and Diu", 20.2763, 73.0167),
  place("Daman", "Daman", "Dadra and Nagar Haveli and Daman and Diu", 20.3974, 72.8328),
  place("Diu", "Diu", "Dadra and Nagar Haveli and Daman and Diu", 20.7144, 70.9874),
  // Madhya Pradesh and Chhattisgarh
  place("Indore", "Indore", "Madhya Pradesh", 22.7196, 75.8577),
  place("Dewas", "Dewas", "Madhya Pradesh", 22.9676, 76.0534),
  place("Ujjain", "Ujjain", "Madhya Pradesh", 23.1765, 75.7885),
  place("Bhopal", "Bhopal", "Madhya Pradesh", 23.2599, 77.4126),
  place("Gwalior", "Gwalior", "Madhya Pradesh", 26.2183, 78.1828),
  place("Sagar", "Sagar", "Madhya Pradesh", 23.8388, 78.7378),
  place("Jabalpur", "Jabalpur", "Madhya Pradesh", 23.1815, 79.9864),
  place("Satna", "Satna", "Madhya Pradesh", 24.6005, 80.8322),
  place("Rewa", "Rewa", "Madhya Pradesh", 24.5362, 81.3037),
  place("Rajnandgaon", "Rajnandgaon", "Chhattisgarh", 21.0972, 81.035),
  place("Bhilai", "Durg", "Chhattisgarh", 21.1938, 81.3509),
  place("Raipur", "Raipur", "Chhattisgarh", 21.2514, 81.6296),
  place("Bilaspur", "Bilaspur", "Chhattisgarh", 22.0797, 82.1409),
  place("Korba", "Korba", "Chhattisgarh", 22.3595, 82.7501),
  // Bihar and Jharkhand
  place("Patna", "Patna", "Bihar", 25.5941, 85.1376),
  place("Gaya", "Gaya", "Bihar", 24.7955, 85.0002),
  place("Muzaffarpur", "Muzaffarpur", "Bihar", 26.1209, 85.3647),
  place("Darbhanga", "Darbhanga", "Bihar", 26.1542, 85.8918),
  place("Bhagalpur", "Bhagalpur", "Bihar", 25.2425, 86.9842),
  place("Ranchi", "Ranchi", "Jharkhand", 23.3441, 85.3096),
  place("Bokaro Steel City", "Bokaro", "Jharkhand", 23.6693, 86.1511),
  place("Dhanbad", "Dhanbad", "Jharkhand", 23.7957, 86.4304),
  place("Jamshedpur", "East Singhbhum", "Jharkhand", 22.8046, 86.2029),
  place("Deoghar", "Deoghar", "Jharkhand", 24.4823, 86.6966),
  // West Bengal, Odisha, Sikkim
  place("Kolkata", "Kolkata", "West Bengal", 22.5726, 88.3639),
  place("Howrah", "Howrah", "West Bengal", 22.5958, 88.2636),
  place("Kharagpur", "Paschim Medinipur", "West Bengal", 22.346, 87.232),
  place("Durgapur", "Paschim Bardhaman", "West Bengal", 23.5204, 87.3119),
  place("Asansol", "Paschim Bardhaman", "West Bengal", 23.6889, 86.9661),
  place("Siliguri", "Darjeeling", "West Bengal", 26.7271, 88.3953),
  place("Darjeeling", "Darjeeling", "West Bengal", 27.036, 88.2627),
  place("Bhubaneswar", "Khordha", "Odisha", 20.2961, 85.8245),
  place("Cuttack", "Cuttack", "Odisha", 20.4625, 85.8828),
  place("Puri", "Puri", "Odisha", 19.8135, 85.8312),
  place("Berhampur", "Ganjam", "Odisha", 19.3149, 84.7941),
  place("Sambalpur", "Sambalpur", "Odisha", 21.4669, 83.9812),
  place("Rourkela", "Sundargarh", "Odisha", 22.2604, 84.8536),
  place("Gangtok", "Gangtok", "Sikkim", 27.3389, 88.6065),
  // North-East
  place("Guwahati", "Kamrup Metropolitan", "Assam", 26.1445, 91.7362),
  place("Tezpur", "Sonitpur", "Assam", 26.6338, 92.8002),
  place("Jorhat", "Jorhat", "Assam", 26.7509, 94.2037),
  place("Dibrugarh", "Dibrugarh", "Assam", 27.4728, 94.912),
  place("Silchar", "Cachar", "Assam", 24.8333, 92.7789),
  place("Itanagar", "Papum Pare", "Arunachal Pradesh", 27.0844, 93.6053),
  place("Shillong", "East Khasi Hills", "Meghalaya", 25.5788, 91.8933),
  place("Imphal", "Imphal West", "Manipur", 24.817, 93.9368),
  place("Aizawl", "Aizawl", "Mizoram", 23.7307, 92.7173),
  place("Kohima", "Kohima", "Nagaland", 25.6751, 94.1086),
  place("Dimapur", "Dimapur", "Nagaland", 25.9091, 93.7276),
  place("Agartala", "West Tripura", "Tripura", 23.8315, 91.2868),
  // Island UTs
  place("Port Blair", "South Andaman", "Andaman and Nicobar Islands", 11.6234, 92.7265),
  place("Kavaratti", "Lakshadweep", "Lakshadweep", 10.5669, 72.642),
];

/** Pan-India trip-planner places: full South-India catalog + rest of India. */
export const INDIA_PLACES: IndiaPlace[] = [
  ...SOUTH_INDIA_PLACES,
  ...REST_OF_INDIA_PLACES,
];

/**
 * Dropdown group order: Karnataka first (home corridor), then the rest of
 * South India, then every other state/UT present, alphabetically.
 */
export const INDIA_PLACE_STATE_ORDER: string[] = [
  "Karnataka",
  "Tamil Nadu",
  "Kerala",
  "Andhra Pradesh",
  "Telangana",
  "Puducherry",
  ...Array.from(new Set(REST_OF_INDIA_PLACES.map((p) => p.state))).sort(),
];

export const POPULAR_INDIA_CORRIDORS: CorridorPreset[] = [
  { id: "mys-mlr", label: "Mysuru -> Mangaluru", corridorTag: "NH-275 Ghats · 255 km", origin: "Mysuru", destination: "Mangaluru" },
  { id: "blr-maa", label: "Bengaluru -> Chennai", corridorTag: "NH-48 Expressway · 345 km", origin: "Bengaluru", destination: "Chennai" },
  { id: "del-jai", label: "Delhi -> Jaipur", corridorTag: "NH-48 · 280 km", origin: "Delhi", destination: "Jaipur" },
  { id: "mum-pune", label: "Mumbai -> Pune", corridorTag: "Mumbai-Pune Expressway · 150 km", origin: "Mumbai", destination: "Pune" },
  { id: "del-agr", label: "Delhi -> Agra", corridorTag: "Yamuna Expressway · 230 km", origin: "Delhi", destination: "Agra" },
  { id: "ahd-mum", label: "Ahmedabad -> Mumbai", corridorTag: "NH-48 · 530 km", origin: "Ahmedabad", destination: "Mumbai" },
  { id: "kol-bbs", label: "Kolkata -> Bhubaneswar", corridorTag: "NH-16 · 440 km", origin: "Kolkata", destination: "Bhubaneswar" },
  { id: "hyd-vga", label: "Hyderabad -> Vijayawada", corridorTag: "NH-65 MegaChargers · 275 km", origin: "Hyderabad", destination: "Vijayawada" },
  { id: "blr-hyd", label: "Bengaluru -> Hyderabad", corridorTag: "NH-44 Spine · 570 km", origin: "Bengaluru", destination: "Hyderabad" },
  { id: "cok-mun", label: "Kochi -> Munnar", corridorTag: "NH-85 High-Range · 130 km", origin: "Kochi", destination: "Munnar" },
];
