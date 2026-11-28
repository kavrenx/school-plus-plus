function hasReview(record) {
  const answer = record?.answers?.[10];
  return (
    record?.reviewState?.deleted !== true &&
    record?.reviewState?.replaced !== true &&
    answer?.status === "answered" &&
    typeof answer.text === "string" &&
    Boolean(answer.text.trim())
  );
}

function validReviewRating(value) {
  return Number.isInteger(value) && value >= 1 && value <= 5;
}

function reviewText(record) {
  return record.reviewState?.textOverride ?? record.answers[10].text;
}

function reviewAuthor(record) {
  return (
    record.reviewState?.linkedProfile?.name ||
    `${record.participant.lastName} ${record.participant.firstName}`
  );
}

function reviewRegistered(record) {
  return Boolean(
    record.participant.profileId || record.reviewState?.linkedProfile?.id,
  );
}

function publicReviews(records) {
  return records
    .filter(
      (record) =>
        hasReview(record) &&
        record.reviewState?.hidden !== true &&
        validReviewRating(record.answers[10].rating),
    )
    .map((record) => {
      const review = record.answers[10];
      return {
        text: reviewText(record),
        rating: review.rating,
        completedAt: record.completedAt,
        author: review.publishName === true ? reviewAuthor(record) : "Аноним",
      };
    });
}

function selectReviews(
  records,
  { query = "", rating = "all", sort = "newest", visibility = "all" } = {},
) {
  const needle = query.trim().toLocaleLowerCase("ru-RU");
  const rows = records.filter(hasReview).filter((record) => {
    const review = record.answers[10];
    const matchesText =
      !needle ||
      `${record.participant.lastName} ${record.participant.firstName} ${reviewAuthor(record)} ${reviewText(record)}`
        .toLocaleLowerCase("ru-RU")
        .includes(needle);
    const matchesRating =
      rating === "all" ||
      (rating === "unrated"
        ? !validReviewRating(review.rating)
        : review.rating === Number(rating));
    const matchesVisibility =
      visibility === "hidden"
        ? record.reviewState?.hidden === true
        : visibility === "visible"
          ? record.reviewState?.hidden !== true
          : true;
    return matchesText && matchesRating && matchesVisibility;
  });
  return rows.sort((a, b) => {
    const byDate = String(b.completedAt).localeCompare(String(a.completedAt));
    if (sort === "oldest") return -byDate;
    if (sort === "highest" || sort === "lowest") {
      const delta = (a.answers[10].rating || 0) - (b.answers[10].rating || 0);
      if (delta) return sort === "highest" ? -delta : delta;
    }
    return byDate || String(a.id).localeCompare(String(b.id));
  });
}

export {
  hasReview,
  validReviewRating,
  publicReviews,
  selectReviews,
  reviewText,
  reviewAuthor,
  reviewRegistered,
};
