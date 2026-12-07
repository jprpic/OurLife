I have this vision of the app that it's simple af, using cloud database only when really needed to.
I want the app to work offline.
I want it to be mobile phone first.

Like, the first implementation of to-do and to-buy lists were local db indexdb only.
Then we introduced cloud database through supabase for necessary online interaction for households. So to-buy and to-do lists can be shared with user's partner.

However, since we introduced it, I dislike the small stutters like when loading households that it shows empty then loads your data.
I dislike the fact that when you open up the app that first data that's loaded is from user's personal household even though their last selected household was the shared household.
Only after 0.5sec does the app notice that and load up correct household data.
I'd like the app to be local first, using supabase as a way to sync the users, not to be the absolutely only way of communication.
Does that make sense?

So I'd treat cloud database as an external system.
For example, all to-do and to-buy items (and steps) would gain column 'synced' and 'external_id'.
The current 'id' column value would be the id that's saved in local indexdb with the 'external_id' being the id that's come from supabase.
I want the app to be seamless in user experience, but to be able to pull/send data to supabase and that should be in the background, not affecting the user.
This would enable the offline use, when user gets internet access, stuff they created would try to sync and update their 'synced' status.
Until its synced, items would have some indication as they're not synced online yet.
On any item mutation 'synced' would first be false, then update api would be called, on success set 'synced' to true. These are not hard implementation rules, just my mental model of how it should behave/work.
When the item is first created it's persisted to the database with 'synced' false and external_id null. Persisted to the local db and then it has call to save it to supabase.
There would be some sync job/function that would pull the data from supabase with filter updated_at > lastSuccessfulSync.
So phone would have to be aware of when it did the last successful sync.
We could also then show the used 'Last update at {datetime}', but maybe not necessary.
The syncs should happen sometimes, maybe on app start, maybe on page refresh.
It would fetch the appropriate data - delta syncs, and apply them to the local db.
All users have equal rights/permissions in household. So partner can delete user's items and that could theoretically cause confusion between them, but that's not really our (developer) problem.
I was thinking of having audit log, but at this moment in time, that's way out of scope.

Since the implementation of households we introduced local dev environment for agents to be able to run and confirm implementation regarding households and supabase in general, so that should come in handy and be a good fundamental for this.