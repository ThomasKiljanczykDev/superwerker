#!/usr/bin/env bash
# Uploads the assets of a fork GitHub Release into your own S3 bucket.
#
# usage: upload-release-assets.sh <release-dir> <bucket-name> [aws-s3-args...]
#
# <release-dir> holds the extracted superwerker-assets.tar.gz (a single <version>/ directory) and
# superwerker.template.yaml. The bucket must be in the region you deploy superwerker into, unless
# its name contains ${AWS::Region} and one bucket per region exists.
set -euo pipefail

dir="${1:?release dir}"
bucket="${2:?bucket name}"
shift 2

export PLACEHOLDER='REPLACE_ASSET_BUCKET'
export BUCKET="$bucket"

# the placeholder only occurs in the root template and in nested templates (.json); zips are untouched
perl -pi -e 's/\Q$ENV{PLACEHOLDER}\E/$ENV{BUCKET}/g' "$dir/superwerker.template.yaml"
find "$dir" -name '*.json' -exec perl -pi -e 's/\Q$ENV{PLACEHOLDER}\E/$ENV{BUCKET}/g' {} +

# the bucket name may contain ${AWS::Region}; upload to the literal bucket the caller targets
upload_bucket="${UPLOAD_BUCKET:-$bucket}"
for version_dir in "$dir"/*/; do
  version="$(basename "$version_dir")"
  aws s3 sync "$version_dir" "s3://${upload_bucket}/${version}/" "$@"
  aws s3 cp "$dir/superwerker.template.yaml" "s3://${upload_bucket}/${version}/templates/superwerker.template.yaml" "$@"
  echo "Template URL: https://${upload_bucket}.s3.amazonaws.com/${version}/templates/superwerker.template.yaml"
done
