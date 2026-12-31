export const permissions = {
	"coursetable/friends": "CourseTable friends",
	"coursetable/worksheet": "Main non-private CourseTable worksheet for a selected term",
	"coursetable/wishlist": "CourseTable wishlist",
};

// Descriptions only until YaleClubs publishes registered endpoints and response types.
export const pendingClubPermissions = {
	"yaleclubs/following": { personal: true, description: "Privately followed clubs, not memberships" },
	"yaleclubs/leaderships": { personal: true, description: "Your club leadership roles" },
	"yaleclubs/leaders": { personal: false, description: "Public club leaders where published" },
};

export type Friend = { netId: string; name: string | null };
export type Access = "available" | "disabled" | "revoked" | "limited" | "unavailable";
export type ReadResult<T> = { status: "available"; data: T } | { status: Exclude<Access, "available"> };

// Internal boundary for the forthcoming ecosystem SDK, not a wire protocol.
// Each call must let Tether evaluate current participation, endpoint and app rules.
// Only trusted backend code supplies the owner. No credentials cross this boundary.
export interface TetherReader {
	friends(owner: string): Promise<ReadResult<{ friends: Friend[] }>>;
	worksheet(owner: string, season: string): Promise<ReadResult<{ season: string; crns: number[] }>>;
	wishlist(owner: string): Promise<ReadResult<{ courses: { season: string; crn: number }[] }>>;
	// Optional metadata only. Don't fetch private records to populate settings.
	status?(owner: string): Promise<{ participating: boolean; friends: Access }>;
}
