## Original spec

This is a major functionality. Households.

We currently have to-buy and to-do lists.
We've just enabled Google OAuth provider and Supabase as cloud database.
I want for user to be able their own private to-do and to-buy lists.
In addition to that, I want the user to be able to create a new household.

The household would represent a new instance of to-buy and to-do lists that's shared with another user.
User should be able to retrieve link or some other simple way to invite other users into the household.
The key, most important part about everything here is **simplicity**.
Only when user wants to create a new household or to sync data to cloud, only then are they prompted to sign in using google provider.
Until then everything is local. This is why we need indexdb and supabase as well.

Later, we will do syncs from local indexdb to supabase when for example someone has no internet and they write items in to-do list or to-buy, those items should be synced when the user gets access to internet. But this functionality and the whole sync itself is currently out of scope. We are targeting household only.

Ok so, when user wants to create a new household, only then are they prompted for log in. Until then everything is local.
On household they should be able to add users via link.
When user wants to join household, they need to log in as well.
I think maybe the best/simplest way to manage access is during creation of household name each user that will belong there. Then ask, which user are you? And then tie that household user to the user that picked that name.
When someone comes in via household join link, they're presented with household users that aren't yet taken.
This way if the household link is leaked, third person can't join because all users are taken.
At least this is my idea, feel free to suggest me an alternative. I've been going with Tricount app as an example.
We need to keep in mind sql relational database, so I'd like a model for all of this up front before implementation.
Also, we have to be aware of where will we put all of this on screen, the application is made for mobile use, so keep that in mind.
I was thinking before/after the logo OurLife? Since it's a global setting, it's an instance of the whole to-do/to-buy so it has to be present at all times, so user has context of where they are adding the items to.
Just to reiterate, user's private to-buy/to-do lists can stay local unless they want it synced. So this is too currently out of scope, we're focusing on houshold.
I was thinking maybe have a dropdown next to OurLife title, but idk since how will that support the Manage Household. I also don't want a screen before to-do/to-buy because for new users i want them to be presented with the simplest design there is. Just a simple to-do/to-buy like it currently is.

Current state of the application is perfect, it's simple af. I want to keep it that way, only very selected minimal functionalities, absolutely no bloat, no login unless literally required and only at that time. That's the spirit of this application.


## First implementation

We took care of the basic household. There is google auth, supabase, models. Household instance is persisted to the supabase. Someone can join the household and claim their spot.

Next functionality on the agenda is data itself.
I want the household data to be saved locally as well.
I was thinking first indexdb, then supabase. But then, we'd have to have periodic lookups to supabase so users don't go out of sync. Idk how often should this be.
Going first indexdb then supabase makes the transitions seamless, currently we have empty grid that then gets filled once the response comes. With local data, this wouldn't be that significant. Also, if user does something offline, when they go online, their actions get applied to the supabase database.
Maybe we should have outbox table for this? Which gets processed into appropriate entities. Maybe this is overengineering. Thoughts?
Anyways, I want the household data retrieval and saving to be less clanky janky and bad. More robust and reliable.