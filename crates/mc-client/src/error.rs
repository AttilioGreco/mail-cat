use thiserror::Error;

#[derive(Debug, Error)]
pub enum ClientError {
    #[error("failed to connect to server at {endpoint}: {reason}")]
    Connection { endpoint: String, reason: String },

    /// The server writes its messages for the user.
    #[error("{}", if .0.message().is_empty() { .0.to_string() } else { .0.message().to_owned() })]
    Grpc(#[from] tonic::Status),

    #[error("server returned incomplete data: {0}")]
    InvalidResponse(String),
}

pub type Result<T> = std::result::Result<T, ClientError>;

#[cfg(test)]
mod tests {
    use super::ClientError;

    #[test]
    fn a_refused_request_shows_the_servers_words_alone() {
        let refused = ClientError::from(tonic::Status::failed_precondition("No account set up"));
        assert_eq!(refused.to_string(), "No account set up");
        let silent = ClientError::from(tonic::Status::unavailable(""));
        assert!(!silent.to_string().is_empty());
    }
}
