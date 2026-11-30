// ReviewGuru Pakistan — taxonomy + cities.
// Same taxonomy as ReviewGuru.lk (spec section 3), Pakistan-adapted:
// Sri Lankan food → Pakistani & Desi; LKR → PKR; +92 phones.
// The STRUCTURE covers the whole of Pakistan from day one; the seed data
// grows progressively (Lahore / Karachi / Islamabad first). Never invent
// a business to fill a category or city.

export interface Category {
	slug: string;
	name: string;
	/** Short label used on cards/pills. */
	shortName: string;
	subcategories: string[];
	/** Simple line-icon key (the page maps this to an inline SVG). */
	icon: string;
}

export const CATEGORIES: Category[] = [
	{
		slug: 'restaurants',
		name: 'Restaurants',
		shortName: 'Restaurants',
		subcategories: [
			'BBQ & Grill',
			'Bakery & Desserts',
			'Buffet',
			'Burgers',
			'Chinese',
			'Fast Food',
			'Fine Dining',
			'Indian',
			'Italian',
			'Japanese',
			'Korean',
			'Pizza',
			'Seafood',
			'Pakistani & Desi',
			'Thai',
			'Vegetarian & Vegan',
		],
		icon: 'utensils',
	},
	{ slug: 'hotels', name: 'Hotels', shortName: 'Hotels', subcategories: [], icon: 'bed' },
	{ slug: 'cafes', name: 'Cafés', shortName: 'Cafés', subcategories: [], icon: 'coffee' },
	{
		slug: 'bars-nightlife',
		name: 'Bars & Nightlife',
		shortName: 'Bars & Nightlife',
		subcategories: [],
		icon: 'wine',
	},
	{
		slug: 'beauty-spa',
		name: 'Beauty & Spa',
		shortName: 'Beauty & Spa',
		subcategories: ['Hair Salon', 'Nail Salon', 'Barbershop', 'Spa & Massage', 'Skincare'],
		icon: 'sparkles',
	},
	{
		slug: 'shopping',
		name: 'Shopping',
		shortName: 'Shopping',
		subcategories: [
			'Clothing',
			'Hardware Store',
			'Online Shopping',
			'Pet Store',
			'Shoes & Footwear',
			'Supermarkets & Grocery',
			'Electronics',
			'Jewellery',
			'Home & Furniture',
			'Books & Stationery',
			'Toys & Kids',
			'Gifts & Souvenirs',
			'Sports & Outdoor',
			'Mobile Phones',
			'Florists',
		],
		icon: 'bag',
	},
	{
		slug: 'services',
		name: 'Services',
		shortName: 'Services',
		subcategories: ['Veterinarian'],
		icon: 'briefcase',
	},
	{
		slug: 'health-medical',
		name: 'Health & Medical',
		shortName: 'Health & Medical',
		subcategories: [
			'Pharmacy',
			'Dental Clinic',
			'GP / Medical Clinic',
			'Hospital',
			'Optician',
			'Medical Labs & Diagnostics',
			'Skin & Aesthetic Clinics',
			'Psychiatrist',
			'Physiotherapy',
		],
		icon: 'heart-pulse',
	},
	{
		slug: 'automotive',
		name: 'Automotive',
		shortName: 'Automotive',
		subcategories: ['Tyre Shop'],
		icon: 'car',
	},
	{
		slug: 'education',
		name: 'Education',
		shortName: 'Education',
		subcategories: ['Tuition Classes & Institutes', 'Tutors'],
		icon: 'graduation-cap',
	},
	{
		slug: 'professionals',
		name: 'Professionals',
		shortName: 'Professionals',
		subcategories: ['Doctors'],
		icon: 'stethoscope',
	},
	{
		slug: 'courier-delivery',
		name: 'Courier & Delivery Services',
		shortName: 'Courier & Delivery',
		subcategories: [
			'Domestic COD Courier',
			'On-Demand / Same-Day',
			'International Express',
			'National Postal',
		],
		icon: 'truck',
	},
	{
		slug: 'weddings-events',
		name: 'Weddings & Events',
		shortName: 'Weddings & Events',
		subcategories: [
			'Wedding Venue',
			'Wedding Photographer',
			'Wedding Planner',
			'Bridal Salon',
			'Wedding Cake Bakery',
		],
		icon: 'rings',
	},
	{
		slug: 'tours-activities',
		name: 'Tours & Activities',
		shortName: 'Tours & Activities',
		subcategories: [
			'Northern Areas Tours',
			'Desert Safari',
			'Cultural & Heritage Tours',
			'Hiking & Trekking',
			'City Tours',
		],
		icon: 'compass',
	},
	{
		slug: 'legal-services',
		name: 'Legal Services',
		shortName: 'Legal Services',
		subcategories: ['Law Firm', 'Lawyers', 'Notary Public'],
		icon: 'scale',
	},
	{
		slug: 'sports-fitness',
		name: 'Sports & Fitness',
		shortName: 'Sports & Fitness',
		subcategories: [
			'Gym',
			'Yoga Studio',
			'Pilates Studio',
			'CrossFit & Functional Fitness',
			'Martial Arts',
			'Swimming Pool',
		],
		icon: 'dumbbell',
	},
];

export function categoryBySlug(slug: string): Category | undefined {
	return CATEGORIES.find((c) => c.slug === slug);
}

export interface City {
	slug: string;
	name: string;
	/** True for the launch cities (seeded first). */
	launch: boolean;
}

export const CITIES: City[] = [
	{ slug: 'lahore', name: 'Lahore', launch: true },
	{ slug: 'karachi', name: 'Karachi', launch: true },
	{ slug: 'islamabad', name: 'Islamabad', launch: true },
	{ slug: 'rawalpindi', name: 'Rawalpindi', launch: false },
	{ slug: 'faisalabad', name: 'Faisalabad', launch: false },
	{ slug: 'multan', name: 'Multan', launch: false },
	{ slug: 'peshawar', name: 'Peshawar', launch: false },
	{ slug: 'quetta', name: 'Quetta', launch: false },
	{ slug: 'sialkot', name: 'Sialkot', launch: false },
	{ slug: 'gujranwala', name: 'Gujranwala', launch: false },
	{ slug: 'hyderabad', name: 'Hyderabad', launch: false },
	{ slug: 'murree', name: 'Murree', launch: false },
	{ slug: 'abbottabad', name: 'Abbottabad', launch: false },
	{ slug: 'bahawalpur', name: 'Bahawalpur', launch: false },
	{ slug: 'sargodha', name: 'Sargodha', launch: false },
	{ slug: 'sukkur', name: 'Sukkur', launch: false },
	{ slug: 'larkana', name: 'Larkana', launch: false },
	{ slug: 'mardan', name: 'Mardan', launch: false },
	{ slug: 'gujrat', name: 'Gujrat', launch: false },
	{ slug: 'jhelum', name: 'Jhelum', launch: false },
];

export function cityBySlug(slug: string): City | undefined {
	return CITIES.find((c) => c.slug === slug);
}

/** Doctor specialties for the /doctors directory (spec section 8). */
export const DOCTOR_SPECIALTIES: string[] = [
	'Physician',
	'Pediatrician',
	'Obstetrician & Gynaecologist',
	'Ophthalmologist',
	'Dental Surgeon',
	'Surgeon',
	'Psychiatrist',
	'Cardiologist',
	'Orthopedic Surgeon',
	'Dermatologist',
	'Radiologist',
	'ENT Surgeon',
	'Rheumatologist',
	'General Surgeon',
	'Haematologist',
	'Endocrinologist',
	'Neurologist',
	'Chest Physician',
	'Family Physician',
	'Oncologist',
	'Urologist',
	'Nephrologist',
	'Venereologist',
	'Oral and Maxillofacial Surgeon',
	'Gastroenterologist',
	'Sports Medicine',
	'Counsellor',
	'Nutritionist',
	'Neurosurgeon',
	'Orthodontist',
	'Cardiothoracic Surgeon',
	'GI Surgeon',
	'Plastic Surgeon',
	'Psychologist',
	'General Physician',
	'Ayurvedic Physician',
];

export const LAWYER_PRACTICE_AREAS: string[] = [
	'Corporate Law',
	'Family Law',
	'Criminal Law',
	'Property Law',
	'Tax Law',
	'Civil Litigation',
	'Immigration Law',
	'Labour Law',
];

export const TUTOR_SUBJECTS: string[] = [
	'Mathematics',
	'Physics',
	'Chemistry',
	'Biology',
	'English',
	'Urdu',
	'Computer Science',
	'Accounting',
	'Economics',
	'Islamiyat',
	'Pakistan Studies',
];
