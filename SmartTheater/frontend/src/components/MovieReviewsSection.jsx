import React, { useEffect, useState } from 'react';
import { Star, CheckCircle2, AlertCircle } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { formatISTDate } from '../utils/formatters';

export default function MovieReviewsSection({ movieId }) {
  const { user } = useAuth();
  const [data, setData] = useState({ reviews: [], average_rating: null, rating_count: 0 });
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const load = () => {
    if (!movieId) return;
    api.getMovieReviews(movieId).then(setData).catch(() => {});
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movieId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setMsg('');
    setErrorMsg('');
    try {
      await api.submitMovieReview(movieId, { rating: Number(rating), comment: comment.trim() || undefined });
      setComment('');
      setMsg('Thanks! Your verified rating has been saved.');
      load();
    } catch (err) {
      setErrorMsg(err.message || 'Could not submit review.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container" style={{ marginTop: '36px', marginBottom: '24px' }}>
      <div className="card" style={{ padding: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '18px' }}>
          <div>
            <h2 style={{ fontSize: '1.35rem', fontWeight: 800, margin: 0 }}>Audience Ratings &amp; Reviews</h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', margin: '4px 0 0' }}>
              Verified reviews from moviegoers with confirmed bookings.
            </p>
          </div>
          {data.rating_count > 0 && (
            <span className="badge-pill badge-teal" style={{ fontSize: '0.88rem', padding: '6px 12px' }}>
              ★ {data.average_rating}/10 ({data.rating_count} review{data.rating_count === 1 ? '' : 's'})
            </span>
          )}
        </div>

        {user?.role === 'Customer' && (
          <form onSubmit={handleSubmit} style={{ padding: '16px', borderRadius: 'var(--radius-md)', background: 'var(--bg-secondary)', marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700 }}>Your rating:</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(n)}
                  aria-label={`Rate ${n} stars`}
                  style={{ color: n <= rating ? '#f59e0b' : 'var(--text-dim)', display: 'inline-flex' }}
                >
                  <Star size={20} fill={n <= rating ? '#f59e0b' : 'none'} />
                </button>
              ))}
            </div>
            <textarea
              className="input-field"
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Share what you liked about this movie (requires a confirmed booking)..."
            />
            {msg && (
              <div style={{ fontSize: '0.82rem', color: 'var(--success-text)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <CheckCircle2 size={14} /> {msg}
              </div>
            )}
            {errorMsg && (
              <div style={{ fontSize: '0.82rem', color: 'var(--danger-text)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <AlertCircle size={14} /> {errorMsg}
              </div>
            )}
            <div>
              <button type="submit" disabled={submitting} className="btn-navy" style={{ padding: '7px 16px', fontSize: '0.84rem' }}>
                {submitting ? 'Submitting…' : 'Submit Review'}
              </button>
            </div>
          </form>
        )}

        {(data.reviews || []).length === 0 ? (
          <div style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>
            No verified customer reviews yet. Be the first to rate after booking!
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {data.reviews.map((rev) => (
              <div key={rev.id} style={{ padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                    {rev.user_name}{' '}
                    {rev.verified_booking && (
                      <span className="badge-pill badge-success" style={{ fontSize: '0.68rem', padding: '1px 7px', marginLeft: '6px' }}>
                        Verified
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.82rem', color: '#f59e0b', fontWeight: 700 }}>
                    {'★'.repeat(rev.rating)}{'☆'.repeat(5 - rev.rating)}
                  </div>
                </div>
                {rev.comment && (
                  <p style={{ margin: '6px 0 4px', fontSize: '0.88rem', color: 'var(--text-main)' }}>{rev.comment}</p>
                )}
                <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>{formatISTDate(rev.created_at)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
