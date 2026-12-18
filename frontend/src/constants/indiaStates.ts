// All 28 states + 8 UTs. Centers are approximate map viewports only.
export const INDIA_STATES: Array<{ name: string; center: [number, number]; zoom: number }> = [
  { name: "Andaman and Nicobar Islands", center: [11.7, 92.7], zoom: 7 },
  { name: "Andhra Pradesh", center: [15.85, 80.55], zoom: 7 },
  { name: "Arunachal Pradesh", center: [28.2, 94.7], zoom: 7 },
  { name: "Assam", center: [26.2, 92.9], zoom: 7 },
  { name: "Bihar", center: [25.6, 85.9], zoom: 7 },
  { name: "Chandigarh", center: [30.73, 76.78], zoom: 11 },
  { name: "Chhattisgarh", center: [21.3, 81.9], zoom: 7 },
  { name: "Dadra and Nagar Haveli and Daman and Diu", center: [20.4, 72.9], zoom: 9 },
  { name: "Delhi", center: [28.61, 77.21], zoom: 10 },
  { name: "Goa", center: [15.3, 74.1], zoom: 9 },
  { name: "Gujarat", center: [22.7, 71.7], zoom: 7 },
  { name: "Haryana", center: [29.1, 76.1], zoom: 8 },
  { name: "Himachal Pradesh", center: [31.9, 77.3], zoom: 8 },
  { name: "Jammu and Kashmir", center: [33.8, 74.9], zoom: 7 },
  { name: "Jharkhand", center: [23.6, 85.6], zoom: 7 },
  { name: "Karnataka", center: [14.7, 76.1], zoom: 7 },
  { name: "Kerala", center: [10.45, 76.35], zoom: 7 },
  { name: "Ladakh", center: [34.2, 77.6], zoom: 7 },
  { name: "Lakshadweep", center: [10.57, 72.64], zoom: 9 },
  { name: "Madhya Pradesh", center: [23.5, 78.7], zoom: 7 },
  { name: "Maharashtra", center: [19.75, 75.7], zoom: 7 },
  { name: "Manipur", center: [24.7, 93.9], zoom: 8 },
  { name: "Meghalaya", center: [25.6, 91.4], zoom: 8 },
  { name: "Mizoram", center: [23.2, 92.9], zoom: 8 },
  { name: "Nagaland", center: [26.2, 94.6], zoom: 8 },
  { name: "Odisha", center: [20.2, 84.6], zoom: 7 },
  { name: "Puducherry", center: [11.93, 79.81], zoom: 10 },
  { name: "Punjab", center: [31.1, 75.3], zoom: 8 },
  { name: "Rajasthan", center: [27.0, 73.9], zoom: 7 },
  { name: "Sikkim", center: [27.5, 88.5], zoom: 9 },
  { name: "Tamil Nadu", center: [11.05, 78.75], zoom: 7 },
  { name: "Telangana", center: [17.85, 79.15], zoom: 7 },
  { name: "Tripura", center: [23.7, 91.7], zoom: 9 },
  { name: "Uttar Pradesh", center: [26.8, 80.9], zoom: 7 },
  { name: "Uttarakhand", center: [30.1, 79.3], zoom: 8 },
  { name: "West Bengal", center: [23.7, 87.9], zoom: 7 },
];
export const INDIA_CENTER: [number, number] = [21.5, 78.9];
export const STATIONS_PAGE_SIZE = 24;
export const LANDING_PREVIEW_SIZE = 24;
export function stateViewport(name: string) {
  return INDIA_STATES.find((s) => s.name === name) ?? { center: INDIA_CENTER, zoom: 5 };
}
